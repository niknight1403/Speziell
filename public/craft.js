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
  const urls=new Map();
  // Release media decoders explicitly before removing a preview or changing
  // views. This also bounds resource use on mobile WebViews.
  function release(host){
    const url=urls.get(host);if(!url)return;urls.delete(host);
    for(const video of host.querySelectorAll('video')){video.pause();video.removeAttribute('src');video.load();}
    URL.revokeObjectURL(url);host.replaceChildren();
  }
  const observer=new MutationObserver(()=>{for(const node of urls.keys()){if(!node.isConnected)release(node);}});
  observer.observe(document.documentElement,{childList:true,subtree:true});
  function clear(){for(const host of urls.keys())release(host);}
  // Local draft preview: only an explicit submit can upload a file. Reject
  // oversize/overlength clips before any network call. Old selections cannot
  // overwrite a newer draft, and every preview URL is revoked when removed.
  function draftMedia(input,el){
    const host=el('div',{className:'craft-preview craft-draft-preview'});
    const status=el('p',{className:'craft-draft-status',textContent:'Noch keine Datei gewählt.'});
    status.id='craft-media-status';status.setAttribute('role','status');status.setAttribute('aria-live','polite');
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
  function card(row,{el,button,load,review,remove,edit,withdraw,history,openProfile,favorite,startInquiry,showStatus=false}){
    const reason=review?reasonControl(el):null;
    const host=el('div',{className:'craft-preview'});
    const open=button(row.mime==='video/mp4'?'Video ansehen (stumm)':'Foto ansehen',async()=>{
      if(!host.isConnected)return;
      const blob=await load(row.id);
      if(!host.isConnected)return;
      if(blob.type!==row.mime)throw new Error('Das Medium entspricht nicht der Vorschau.');
      release(host);
      const url=URL.createObjectURL(blob);urls.set(host,url);
      const media=row.mime==='video/mp4'?el('video',{src:url,controls:true,playsInline:true,muted:true,preload:'metadata'}):el('img',{src:url,alt:row.title});
      if(row.mime==='video/mp4')media.setAttribute('aria-label','Stummes Video: '+row.title);
      host.replaceChildren(media);return 'Vorschau geladen.';
    });
    const label=categories.find(c=>c[0]===row.category)?.[1]??'Eigene Innovation';
    const status={pending:'Wartet auf interne Prüfung',approved:'Für internen Test freigegeben',hidden:'Nicht freigegeben'}[row.status];
    const facts=[['Materialien',row.materials],['Spezialtechnik',row.technique],['Einsatzmöglichkeiten',row.applications]].filter(([,v])=>typeof v==='string'&&v.trim());
    const details=facts.length?el('div',{className:'craft-facts'},el('p',{className:'craft-byline',textContent:'Angaben des Betriebs'}),el('dl',{},...facts.flatMap(([label,value])=>[el('dt',{textContent:label}),el('dd',{textContent:value})]))):null;
    return el('article',{className:'craft-card'},el('span',{className:'craft-category',textContent:label}),
      el('h3',{textContent:row.title}),el('p',{className:'craft-byline',textContent:row.company_name}),
      el('p',{textContent:row.description}),details,showStatus?el('p',{className:'craft-byline',textContent:status+' · Fassung '+row.revision+(row.rights_withdrawn_at?' · Rechte zurückgezogen':'')}):null,
      host,open,openProfile&&row.profile_id?button('Werkstatt ansehen',()=>openProfile(row.profile_id)):null,favorite?favorite(row):null,startInquiry&&row.status==='approved'?button('Projekt anfragen',()=>startInquiry(row)):null,review&&row.status!=='approved'&&!row.rights_withdrawn_at?button('Intern freigeben',()=>review(row.id,true,row.revision,row.moderation_revision,'reviewed')):null,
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
  window.SpeziellCraft=Object.freeze({categories,card,collection,clear,draftMedia});
})();
