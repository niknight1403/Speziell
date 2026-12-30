'use strict';
(() => {
  const categories=Object.freeze([
    ['besondere-boeden','Außergewöhnliche Böden','Strukturen, Effekte und Sonderbeläge'],
    ['fugenlos-stein-marmor','Fugenlos · Stein & Marmor','Besondere Wand- und Bodenoberflächen'],
    ['led-licht','LED & Lichtkunst','Licht, wie man es selten sieht'],
    ['wasser-glas','Wasser & Glas','Inszenierungen mit Reflexion, Wasser und Glas'],
    ['bewegliche-boeden','Bewegliche Böden','Verwandelbare und kinetische Raumideen'],
    ['eigene-innovation','Eigene Innovation','Erfindungen und ungewöhnliche Handwerkstechniken'],
  ]);
  const urls=new Map(),remote=new Map();
  const MAX_REMOTE=2,MAX_BYTES=3*1024*1024,LOAD_TIMEOUT=15000,DISPLAY_TIMEOUT=90000,RECHECK_INTERVAL=15000,RECHECK_TIMEOUT=5000;
  let previewSequence=0;
  // Release actual decoders and object URLs on close, eviction or view change.
  function release(host){
    const url=urls.get(host);if(!url)return;urls.delete(host);
    for(const video of host.querySelectorAll('video')){video.pause();video.removeAttribute('src');video.load();}
    for(const img of host.querySelectorAll('img'))img.removeAttribute('src');
    URL.revokeObjectURL(url);host.replaceChildren();
  }
  function closeRemote(host,message='Vorschau geschlossen. Du kannst sie erneut öffnen.'){
    const entry=remote.get(host);if(!entry)return;
    remote.delete(host);clearTimeout(entry.timer);clearTimeout(entry.validationTimer);clearTimeout(entry.deadline);entry.controller.abort();release(host);
    entry.status.textContent=message;entry.status.dataset.phase='closed';entry.close.hidden=true;
  }
  function closePreviews(message){
    for(const host of [...remote.keys()])closeRemote(host,message);
  }
  const observer=new MutationObserver(()=>{
    for(const host of remote.keys())if(!host.isConnected)closeRemote(host,'');
    for(const node of urls.keys())if(!node.isConnected)release(node);
  });
  observer.observe(document.documentElement,{childList:true,subtree:true});
  // Closing a project gallery must not leave a hidden video decoder playing.
  document.addEventListener('toggle',event=>{
    if(event.target instanceof HTMLDetailsElement&&!event.target.open){
      for(const host of remote.keys())if(event.target.contains(host))closeRemote(host);
    }
  },true);
  document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='hidden')closePreviews('Aus Datenschutzgründen geschlossen. Bitte erneut öffnen.');});
  window.addEventListener('pagehide',()=>clear());
  window.addEventListener('offline',()=>closePreviews('Verbindung unterbrochen. Bitte bei Bedarf erneut öffnen.'));
  function clear(){closePreviews('');for(const host of urls.keys())release(host);}
  // An exact content revision is checked twice: once for the actual bytes
  // and again without media bytes before decode/display. This closes the
  // in-flight withdrawal window up to the last authorization check.
  async function loadRemote(row,signal,requestToken,assertCurrent,onUnauthorized,kind='craft'){
    if(!requestToken)throw new Error('Bitte neu anmelden.');
    if(kind!=='craft'&&kind!=='unikate')throw new Error('Unbekannter Medienbereich.');
    const path=(kind==='unikate'?'/unikate/media/'+encodeURIComponent(row.id):'/craft/cards/'+encodeURIComponent(row.id)+'/media')+'?revision='+encodeURIComponent(row.revision);
    const request=async method=>{
      let response;
      try{response=await fetch(path,{method,headers:{authorization:'Bearer '+requestToken},cache:'no-store',signal});}
      catch(error){assertCurrent();if(signal.aborted)throw error;throw new Error('Keine Verbindung. Bitte erneut versuchen.');}
      assertCurrent();
      if(response.status===401){onUnauthorized();throw new Error('Sitzung beendet. Bitte neu anmelden.');}
      if(response.status===404)throw new Error('Medium nicht mehr verfügbar. Bitte lade die Galerie neu.');
      if(response.status===429)throw new Error('Zu viele Vorschauen. Warte kurz und versuche es erneut.');
      if(!response.ok)throw new Error('Vorschau nicht verfügbar. Bitte erneut versuchen.');
      return response;
    };
    const response=await request('GET');
    const blob=await response.blob();assertCurrent();
    if(signal.aborted)throw new Error('Vorschau geschlossen.');
    if(blob.type!==row.mime||!blob.size||blob.size>MAX_BYTES)throw new Error('Das Medium entspricht nicht der Vorschau.');
    const validate=async()=>{await request('HEAD');assertCurrent();if(signal.aborted)throw new Error('Vorschau geschlossen.');};
    await validate();
    return {blob,validate};
  }
  function decoded(media,event,signal){
    return new Promise((resolve,reject)=>{
      let done=false;
      const finish=error=>{if(done)return;done=true;media.removeEventListener(event,onload);media.removeEventListener('error',onerror);signal.removeEventListener('abort',onabort);error?reject(error):resolve();};
      const onload=()=>finish();
      const onerror=()=>finish(new Error('Medium ist nicht lesbar. Bitte erneut versuchen.'));
      const onabort=()=>finish(new Error('Vorschau geschlossen.'));
      if(signal.aborted){onabort();return;}
      media.addEventListener(event,onload,{once:true});media.addEventListener('error',onerror,{once:true});signal.addEventListener('abort',onabort,{once:true});
    });
  }
  // Local draft preview: only an explicit submit can upload a file. Reject
  // oversize/overlength clips before any network call. Old selections cannot
  // overwrite a newer draft, and every preview URL is revoked when removed.
  function draftMedia(input,el,statusId='craft-media-status'){
    const host=el('div',{className:'craft-preview craft-draft-preview'});
    const status=el('p',{className:'craft-draft-status',textContent:'Noch keine Datei gewählt.'});
    status.id=statusId;status.setAttribute('role','status');status.setAttribute('aria-live','polite');status.setAttribute('aria-atomic','true');
    input.setAttribute('aria-describedby',status.id);
    const cancel=el('button',{type:'button',className:'quiet',textContent:'Dateiauswahl entfernen',hidden:true});
    const panel=el('div',{className:'craft-draft'},status,host,cancel);
    let generation=0,checked=null,verification=Promise.resolve(null),locked=false;
    function say(text,phase='idle'){status.textContent=text;status.dataset.phase=phase;}
    function discard(){release(host);host.replaceChildren();checked=null;}
    function remove(){if(locked)return;generation++;discard();input.value='';input.setCustomValidity('');input.dispatchEvent(new Event('change',{bubbles:true}));cancel.hidden=true;verification=Promise.resolve(null);say('Keine Datei gewählt. Deine übrigen Angaben bleiben erhalten.');}
    cancel.addEventListener('click',remove);
    function verify(){
      const current=++generation,file=input.files[0];discard();input.setCustomValidity('');cancel.hidden=!file;
      if(!file){say('Noch keine Datei gewählt.');return Promise.resolve(null);}
      const invalid=text=>{if(generation===current&&panel.isConnected){input.setCustomValidity(text);say(text,'error');}return null;};
      if(file.size===0)return Promise.resolve(invalid('Diese Datei ist leer. Bitte eine andere wählen.'));
      if(file.size>4*1024*1024)return Promise.resolve(invalid('Datei ist größer als 4 MB. Bitte in deiner Galerie exportieren oder kürzen und erneut auswählen. Es wurde nichts hochgeladen.'));
      const kind=file.type.startsWith('image/')?'image':file.type==='video/mp4'||((!file.type||file.type==='application/octet-stream')&&file.name.toLowerCase().endsWith('.mp4'))?'video':null;
      if(!kind)return Promise.resolve(invalid('Bitte ein Foto oder MP4 wählen. Es wurde nichts hochgeladen.'));
      const media=kind==='video'?el('video',{controls:true,playsInline:true,muted:true,preload:'metadata'}):el('img',{alt:'Lokale Vorschau deiner Arbeitsprobe'});
      if(kind==='video')media.setAttribute('aria-label','Lokale stumme Clipvorschau');
      const url=URL.createObjectURL(kind==='video'?new Blob([file],{type:'video/mp4'}):file);urls.set(host,url);
      say('Datei wird lokal geprüft …','checking');host.replaceChildren(media);
      return new Promise(resolve=>{
        let done=false;const event=kind==='video'?'loadedmetadata':'load';
        const finish=error=>{
          if(done)return;done=true;clearTimeout(timer);media.removeEventListener(event,onload);media.removeEventListener('error',onerror);
          if(generation!==current||!panel.isConnected){resolve(null);return;}
          if(error){discard();resolve(invalid(error));return;}
          const bytes=(file.size/1048576).toFixed(2).replace('.',',');
          checked={file,kind};say(kind==='video'?`Bereit: ${bytes} MB · ${media.duration.toFixed(1).replace('.',',')} s · stumm. Noch nicht hochgeladen.`:`Bereit: ${bytes} MB · Foto. Noch nicht hochgeladen.`,'ready');resolve(checked);
        };
        const onload=()=>finish(kind==='video'&&(!Number.isFinite(media.duration)||media.duration<=0||media.duration>12||!media.videoWidth||!media.videoHeight)?'Clip höchstens 12 Sekunden. Bitte kürzen und erneut auswählen. Es wurde nichts hochgeladen.':null);
        const onerror=()=>finish('Datei kann nicht angezeigt werden. Bitte ein anderes Foto oder ein abspielbares MP4 wählen.');
        const timer=setTimeout(()=>finish('Lokale Vorschau nicht lesbar. Bitte Datei erneut auswählen.'),15000);
        media.addEventListener(event,onload);media.addEventListener('error',onerror);media.src=url;
      });
    }
    input.addEventListener('change',()=>{verification=verify();});
    return {panel,async prepare(){const item=await verification;if(!item||item!==checked||item.file!==input.files[0])throw new Error('Bitte wähle eine gültige Datei. Deine Angaben bleiben erhalten.');return item;},
      lock(value){locked=value;input.disabled=value;cancel.disabled=value;if(value&&checked?.kind==='video')release(host);},say};
  }
  function reasonControl(el){
    const select=el('select',{className:'craft-review-reason','aria-label':'Grund für Ausblendung'},...[
      ['rights_unverified','Rechte nicht geklärt'],['privacy','Datenschutz'],['quality','Darstellung unzureichend'],['other','Sonstiger Prüfgrund']
    ].map(([value,label])=>el('option',{value,textContent:label})));
    return {select,node:el('label',{},'Grund für Ausblendung',select)};
  }
  function mediaPreview(row,{el,button,load}){
    const host=el('div',{className:'craft-preview'});
    const previewStatus=el('p',{className:'craft-preview-state',id:'craft-preview-state-'+(++previewSequence)});previewStatus.setAttribute('role','status');previewStatus.setAttribute('aria-live','polite');previewStatus.setAttribute('aria-atomic','true');
    const close=button('Vorschau schließen',async()=>{closeRemote(host);if(open.isConnected)open.focus();return '';});close.hidden=true;
    const open=button(row.mime==='video/mp4'?'Video ansehen (stumm)':'Foto ansehen',async()=>{
      if(!host.isConnected)return '';
      closeRemote(host,'');
      for(const [prior,entry] of remote)if(row.mime==='video/mp4'&&entry.mime==='video/mp4')closeRemote(prior,'Andere Videovorschau geöffnet.');
      while(remote.size>=MAX_REMOTE)closeRemote(remote.keys().next().value,'Älteste Vorschau geschlossen. Du kannst sie erneut öffnen.');
      const controller=new AbortController(),entry={controller,status:previewStatus,close,mime:row.mime,timer:null};
      remote.set(host,entry);const current=()=>remote.get(host)===entry&&host.isConnected&&!controller.signal.aborted;
      previewStatus.textContent='Vorschau wird geladen …';previewStatus.dataset.phase='loading';close.hidden=false;
      entry.timer=setTimeout(()=>{if(current())closeRemote(host,'Zeitlimit erreicht. Bitte erneut versuchen.');},LOAD_TIMEOUT);
      try{
        const {blob,validate}=await load(row,controller.signal);if(!current())return '';
        if(blob.type!==row.mime||!blob.size||blob.size>MAX_BYTES)throw new Error('Das Medium entspricht nicht der Vorschau.');
        const url=URL.createObjectURL(blob);urls.set(host,url);
        const video=row.mime==='video/mp4';
        const media=video?el('video',{controls:true,playsInline:true,muted:true,preload:'metadata'}):el('img',{alt:row.title});
        if(video)media.setAttribute('aria-label','Stummes Video: '+row.title);
        const ready=decoded(media,video?'loadedmetadata':'load',controller.signal);
        host.replaceChildren(media);media.src=url;await ready;
        if(!current())return '';
        if(video?!media.videoWidth:!media.naturalWidth)throw new Error('Medium ist nicht lesbar. Bitte erneut versuchen.');
        clearTimeout(entry.timer);entry.timer=setTimeout(()=>{if(current())closeRemote(host,'Vorschau aus Datenschutzgründen geschlossen. Bitte bei Bedarf erneut öffnen.');},DISPLAY_TIMEOUT);
        // Reconfirm still-open previews without fetching bytes. A disconnected
        // or denied check fails closed rather than displaying stale media.
        const recheck=async()=>{
          if(!current())return;
          entry.deadline=setTimeout(()=>{if(current())closeRemote(host,'Verfügbarkeit konnte nicht bestätigt werden. Bitte erneut öffnen.');},RECHECK_TIMEOUT);
          try{await validate();if(current())entry.validationTimer=setTimeout(recheck,RECHECK_INTERVAL);}
          catch(error){if(current()){closeRemote(host,error.message||'Verfügbarkeit konnte nicht bestätigt werden.');previewStatus.dataset.phase='error';}}
          finally{clearTimeout(entry.deadline);}
        };
        entry.validationTimer=setTimeout(recheck,RECHECK_INTERVAL);
        previewStatus.textContent='Vorschau geladen.';previewStatus.dataset.phase='ready';
        return 'Vorschau geladen.';
      }catch(error){
        if(!current())return '';
        closeRemote(host,error.message||'Vorschau nicht verfügbar. Bitte erneut versuchen.');previewStatus.dataset.phase='error';
        return '';
      }
    });
    open.setAttribute('aria-describedby',previewStatus.id);close.setAttribute('aria-describedby',previewStatus.id);
    return [host,previewStatus,open,close];
  }
  function card(row,{el,button,load,review,remove,edit,withdraw,history,openProfile,favorite,startInquiry,showStatus=false}){
    const reason=review?reasonControl(el):null;
    const previews=mediaPreview(row,{el,button,load});
    const label=categories.find(c=>c[0]===row.category)?.[1]??'Eigene Innovation';
    const status={pending:'Wartet auf interne Prüfung',approved:'Für internen Test freigegeben',hidden:'Nicht freigegeben'}[row.status];
    const facts=[['Materialien',row.materials],['Spezialtechnik',row.technique],['Einsatzmöglichkeiten',row.applications]].filter(([,v])=>typeof v==='string'&&v.trim());
    const details=facts.length?el('div',{className:'craft-facts'},el('p',{className:'craft-byline',textContent:'Angaben des Betriebs'}),el('dl',{},...facts.flatMap(([label,value])=>[el('dt',{textContent:label}),el('dd',{textContent:value})]))):null;
    return el('article',{className:'craft-card'},el('span',{className:'craft-category',textContent:label}),
      el('h3',{textContent:row.title}),el('p',{className:'craft-byline',textContent:row.company_name}),
      el('p',{textContent:row.description}),details,showStatus?el('p',{className:'craft-byline',textContent:status+' · Fassung '+row.revision+(row.rights_withdrawn_at?' · Rechte zurückgezogen':'')}):null,
      ...previews,openProfile&&row.profile_id?button('Werkstatt ansehen',()=>openProfile(row.profile_id)):null,favorite?favorite(row):null,startInquiry&&row.status==='approved'?button('Projekt anfragen',()=>startInquiry(row)):null,review&&row.status!=='approved'&&!row.rights_withdrawn_at?button('Intern freigeben',()=>review(row.id,true,row.revision,row.moderation_revision,'reviewed')):null,
      review&&row.status!=='hidden'?reason.node:null,review&&row.status!=='hidden'?button(row.status==='approved'?'Interne Freigabe zurückziehen':'Nicht freigeben',()=>review(row.id,false,row.revision,row.moderation_revision,reason.select.value)):null,
      withdraw&&!row.rights_withdrawn_at?button('Darstellungsrechte zurückziehen',()=>withdraw(row.id,row.moderation_revision)):null,history?history('card',row.id):null,
      remove?button('Beitrag löschen',()=>remove(row.id)):null,edit?edit(row):null);
  }
  function collection(row,options){
    const {el,button,load,review,remove,withdraw,history,openProfile,favorite,startInquiry,showStatus=false}=options;
    const reason=review?reasonControl(el):null;
    const members=el('div',{className:'craft-grid'},...row.members.map(member=>card(member,{el,button,load,showStatus,openProfile,favorite,startInquiry})));
    const detail=el('details',{className:'craft-collection-detail'},el('summary',{textContent:'Arbeitsproben ansehen ('+row.members.length+')'}),members);
    const status={pending:'Wartet auf interne Prüfung',approved:'Für internen Test freigegeben',hidden:'Nicht freigegeben'}[row.status];
    const approve=review&&row.status!=='approved'&&!row.rights_withdrawn_at?button('Galerie intern freigeben',()=>review(row.id,true,row.revision,'reviewed')):null;
    if(approve&&!row.members_ready)approve.disabled=true;
    return el('article',{className:'craft-collection'},el('span',{className:'craft-category',textContent:'Projektgalerie'}),
      el('h3',{textContent:row.title}),el('p',{className:'craft-byline',textContent:row.company_name}),el('p',{textContent:row.description}),
      showStatus?el('p',{className:'craft-byline',textContent:status+' · '+row.members.length+' von '+row.expected_count+' Arbeitsproben'+(row.rights_withdrawn_at?' · Rechte zurückgezogen':'')}):null,
      showStatus&&!row.members_ready?el('p',{textContent:'Alle ursprünglichen Arbeitsproben müssen einzeln freigegeben sein. Fehlende oder widerrufene Inhalte sperren die Galerie.'}):null,
      detail,openProfile&&row.profile_id?button('Werkstatt ansehen',()=>openProfile(row.profile_id)):null,approve,review&&row.status!=='hidden'?reason.node:null,review&&row.status!=='hidden'?button('Galerie ausblenden',()=>review(row.id,false,row.revision,reason.select.value)):null,
      withdraw&&!row.rights_withdrawn_at?button('Galerie-Darstellungsrechte zurückziehen',()=>withdraw(row.id,row.revision)):null,history?history('collection',row.id):null,
      remove?button('Nur Galerie löschen',()=>remove(row.id)):null);
  }
  window.SpeziellCraft=Object.freeze({categories,card,collection,clear,closePreviews,loadRemote,draftMedia,mediaPreview});
})();
