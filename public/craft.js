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
  const observer=new MutationObserver(()=>{for(const [node,url] of urls){if(!node.isConnected){URL.revokeObjectURL(url);urls.delete(node);}}});
  observer.observe(document.documentElement,{childList:true,subtree:true});
  function clear(){for(const url of urls.values())URL.revokeObjectURL(url);urls.clear();}
  function card(row,{el,button,load,review,remove,showStatus=false}){
    const host=el('div',{className:'craft-preview'});
    const open=button(row.mime==='video/mp4'?'Video ansehen (stumm)':'Foto ansehen',async()=>{
      if(!host.isConnected)return;
      const blob=await load(row.id);
      if(!host.isConnected)return;
      if(blob.type!==row.mime)throw new Error('Das Medium entspricht nicht der Vorschau.');
      const old=urls.get(host);if(old)URL.revokeObjectURL(old);
      const url=URL.createObjectURL(blob);urls.set(host,url);
      const media=row.mime==='video/mp4'?el('video',{src:url,controls:true,playsInline:true,muted:true,preload:'metadata'}):el('img',{src:url,alt:row.title});
      if(row.mime==='video/mp4')media.setAttribute('aria-label','Stummes Video: '+row.title);
      host.replaceChildren(media);return 'Vorschau geladen.';
    });
    const label=categories.find(c=>c[0]===row.category)?.[1]??'Eigene Innovation';
    const status={pending:'Wartet auf interne Prüfung',approved:'Für internen Test freigegeben',hidden:'Nicht freigegeben'}[row.status];
    return el('article',{className:'craft-card'},el('span',{className:'craft-category',textContent:label}),
      el('h3',{textContent:row.title}),el('p',{className:'craft-byline',textContent:row.company_name}),
      el('p',{textContent:row.description}),showStatus?el('p',{className:'craft-byline',textContent:status}):null,
      host,open,review&&row.status!=='approved'?button('Intern freigeben',()=>review(row.id,true)):null,
      review&&row.status!=='hidden'?button(row.status==='approved'?'Interne Freigabe zurückziehen':'Nicht freigeben',()=>review(row.id,false)):null,
      remove?button('Beitrag löschen',()=>remove(row.id)):null);
  }
  function collection(row,options){
    const {el,button,load,review,remove,showStatus=false}=options;
    const members=el('div',{className:'craft-grid'},...row.members.map(member=>card(member,{el,button,load,showStatus})));
    const detail=el('details',{className:'craft-collection-detail'},el('summary',{textContent:'Arbeitsproben ansehen ('+row.members.length+')'}),members);
    const status={pending:'Wartet auf interne Prüfung',approved:'Für internen Test freigegeben',hidden:'Nicht freigegeben'}[row.status];
    const approve=review&&row.status!=='approved'?button('Galerie intern freigeben',()=>review(row.id,true)):null;
    if(approve&&!row.members_ready)approve.disabled=true;
    return el('article',{className:'craft-collection'},el('span',{className:'craft-category',textContent:'Projektgalerie'}),
      el('h3',{textContent:row.title}),el('p',{className:'craft-byline',textContent:row.company_name}),el('p',{textContent:row.description}),
      showStatus?el('p',{className:'craft-byline',textContent:status+' · '+row.members.length+' von '+row.expected_count+' Arbeitsproben'}):null,
      showStatus&&!row.members_ready?el('p',{textContent:'Alle ursprünglichen Arbeitsproben müssen einzeln freigegeben sein. Fehlende oder widerrufene Inhalte sperren die Galerie.'}):null,
      detail,approve,review&&row.status!=='hidden'?button('Galerie ausblenden',()=>review(row.id,false)):null,
      remove?button('Nur Galerie löschen',()=>remove(row.id)):null);
  }
  window.SpeziellCraft=Object.freeze({categories,card,collection,clear});
})();
