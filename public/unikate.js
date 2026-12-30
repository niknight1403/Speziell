'use strict';
(() => {
  const categories=Object.freeze([
    ['tische','Tische'],['moebel','Möbel & Einzelstücke'],['leuchten','Leuchten & Lichtkunst'],
    ['deko-kunst','Dekoration & Kunst'],['keramik-glas','Keramik & Glas'],['schmuck-textil','Schmuck & Textilien'],
    ['garten','Garten & Außenbereich'],['sonstiges','Weitere Unikate']
  ]);
  const money=cents=>new Intl.NumberFormat('de-DE',{style:'currency',currency:'EUR'}).format(cents/100);
  const decimal=cents=>cents==null?'':(Math.floor(cents/100)+','+String(cents%100).padStart(2,'0'));
  function parsePrice(raw){
    const value=raw.trim(),match=/^(\d{1,5})(?:[,.](\d{1,2}))?$/.exec(value);
    if(!match)throw new Error('Bitte gib einen Preis in Euro mit höchstens zwei Nachkommastellen ein (z. B. 129,90).');
    const cents=Number(match[1])*100+Number((match[2]??'').padEnd(2,'0'));
    if(cents<1||cents>9999999)throw new Error('Der unverbindliche Testpreis muss zwischen 0,01 € und 99.999,99 € liegen.');
    return cents;
  }
  function editor(row,{el,runControl,save,a11y}){
    const editing=!!row,form=el('form',{className:'unikate-editor'});
    if(editing)form.dataset.unikateEdit=row.id;else form.id='unikate-create';
    const fields={};
    function input(name,label,props={}){
      const node=el('input',{name,required:true,...props});
      fields[name]=node;return el('label',{},label,node);
    }
    function select(name,label,choices,value){
      const node=el('select',{name,required:true},...choices.map(([v,t])=>el('option',{value:v,textContent:t})));
      node.value=value??choices[0][0];fields[name]=node;return el('label',{},label,node);
    }
    function checkbox(name,label,checked=false,required=false){
      const node=el('input',{type:'checkbox',name,checked,required,className:'craft-checkbox'});
      fields[name]=node;return el('label',{className:'craft-rights'},node,label);
    }
    const description=el('textarea',{name:'description',required:true,rows:4,minLength:15,maxLength:1200,value:row?.description??'',placeholder:'Was macht dein selbstgebautes Stück besonders?'});
    fields.description=description;
    const basics=el('div',{className:'unikate-editor-grid'},
      select('category','Kategorie',categories,row?.category),
      input('title','Name des Unikats',{type:'text',minLength:3,maxLength:100,value:row?.title??'',placeholder:'z. B. eigener Massivholztisch'}),
      input('materials','Materialien',{type:'text',minLength:2,maxLength:180,value:row?.materials??'',placeholder:'z. B. Eiche, Metall, Glas'}),
      el('label',{},'Beschreibung und Besonderheiten',description));
    const dimensions=el('fieldset',{className:'unikate-fieldset'},el('legend',{textContent:'Maße in Millimetern (optional)'}),
      el('p',{className:'field-hint',textContent:'Entweder alle drei Maße eintragen oder alle leer lassen.'}),
      el('div',{className:'unikate-dimensions'},
        input('widthMm','Breite (mm)',{type:'number',required:false,min:1,max:10000,step:1,value:row?.dimensions?.widthMm??''}),
        input('heightMm','Höhe (mm)',{type:'number',required:false,min:1,max:10000,step:1,value:row?.dimensions?.heightMm??''}),
        input('depthMm','Tiefe (mm)',{type:'number',required:false,min:1,max:10000,step:1,value:row?.dimensions?.depthMm??''})));
    const offer=el('fieldset',{className:'unikate-fieldset'},el('legend',{textContent:'Unverbindliche Angebotsidee'}),el('p',{className:'field-hint',textContent:'Nur private Testangaben. Es entsteht kein Kaufvertrag, keine Zahlung und kein veröffentlichtes Angebot.'}),
      el('div',{className:'unikate-editor-grid'},
        input('price','Preisidee pro Stück (€)',{type:'text',inputMode:'decimal',maxLength:8,value:decimal(row?.priceCents),placeholder:'129,90'}),
        select('pieceKind','Einzelstück oder Kleinserie',[['unique','Ein einzelnes Unikat'],['series','Kleine Serie (2–10 Stück)']],row?.pieceKind),
        input('quantityTotal','Gesamtstückzahl',{type:'number',min:1,max:10,step:1,value:row?.quantityTotal??1}),
        input('quantityAvailable','Davon verfügbar',{type:'number',min:0,max:10,step:1,value:row?.quantityAvailable??1})),
      checkbox('pickup','Abholung wäre möglich',row?.pickup??false),
      checkbox('shipping','Versand wäre möglich',row?.shipping??false));
    function setQuantityRules(changed=false){
      const unique=fields.pieceKind.value==='unique';
      fields.quantityTotal.min=unique?'1':'2';fields.quantityTotal.max=unique?'1':'10';
      if(unique)fields.quantityTotal.value='1';
      else if(changed&&Number(fields.quantityTotal.value)<2)fields.quantityTotal.value='2';
      fields.quantityAvailable.max=fields.quantityTotal.value||'10';
      if(changed&&Number(fields.quantityAvailable.value)>Number(fields.quantityTotal.value))fields.quantityAvailable.value=fields.quantityTotal.value;
    }
    fields.pieceKind.addEventListener('change',()=>setQuantityRules(true));
    fields.quantityTotal.addEventListener('input',()=>setQuantityRules(false));setQuantityRules(false);
    const rights=checkbox('rights','Ich habe das Stück selbst hergestellt bzw. die erforderlichen Rechte, bestätige seine Angaben und habe keine fremden Kontakt- oder Personendaten eingetragen.',false,true);
    const submit=el('button',{type:'submit',className:'unikate-primary',textContent:editing?'Entwurf aktualisieren':'Privaten Entwurf speichern'});
    const requestId=editing?null:crypto.randomUUID();
    form.append(basics,dimensions,offer,rights,submit);
    form.setAttribute('aria-label',editing?'Unikat-Entwurf bearbeiten':'Neuen Unikat-Entwurf anlegen');
    a11y.bindForm(form,editing?'Entwurf bearbeiten':'Entwurf anlegen');
    form.addEventListener('submit',event=>{
      event.preventDefault();
      return runControl(submit,async()=>{
        const all=[fields.widthMm.value,fields.heightMm.value,fields.depthMm.value];
        if(all.some(Boolean)&&!all.every(Boolean))throw new Error('Bitte gib alle drei Maße an oder lass alle drei leer.');
        if(!fields.pickup.checked&&!fields.shipping.checked)throw new Error('Bitte wähle mindestens eine mögliche Übergabeart.');
        if(!fields.rights.checked)throw new Error('Bitte bestätige die Rechte.');
        const data={category:fields.category.value,title:fields.title.value,description:fields.description.value,materials:fields.materials.value,
          dimensions:all.every(Boolean)?{widthMm:Number(all[0]),heightMm:Number(all[1]),depthMm:Number(all[2])}:null,
          priceCents:parsePrice(fields.price.value),pieceKind:fields.pieceKind.value,quantityTotal:Number(fields.quantityTotal.value),quantityAvailable:Number(fields.quantityAvailable.value),
          pickup:fields.pickup.checked,shipping:fields.shipping.checked,rights:true,...(editing?{revision:row.revision}:{clientRequestId:requestId})};
        await save(row,data);
      });
    });
    return form;
  }
  const states={draft:'Privater Entwurf',pending:'Interne Prüfung ausstehend',approved:'Intern freigegeben',hidden:'Ausgeblendet'};
  const reviewReasons={rights_unverified:'Rechte nicht geklärt',privacy:'Datenschutz',quality:'Darstellung unzureichend',other:'Sonstiger Prüfgrund',owner_withdrawn:'Darstellungsrechte zurückgezogen',safety:'Sicherheitsbedenken',restricted:'Unzulässiger Gegenstand',misleading:'Irreführende Angaben'};
  function liveStatus(node){node.setAttribute('role','status');node.setAttribute('aria-live','polite');node.setAttribute('aria-atomic','true');return node;}
  async function jpeg(file){
    let bitmap;try{bitmap=await createImageBitmap(file);}catch{throw new Error('Dieses Foto kann nicht gelesen werden. Bitte JPG oder PNG wählen.');}
    try{
      const scale=Math.min(1,1600/Math.max(bitmap.width,bitmap.height)),canvas=document.createElement('canvas');
      canvas.width=Math.max(1,Math.round(bitmap.width*scale));canvas.height=Math.max(1,Math.round(bitmap.height*scale));
      const ctx=canvas.getContext('2d');ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,canvas.height);ctx.drawImage(bitmap,0,0,canvas.width,canvas.height);
      const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/jpeg',.82));
      if(!blob)throw new Error('Foto konnte nicht umgewandelt werden.');return blob;
    }finally{bitmap.close();}
  }
  function base64(blob){return new Promise((resolve,reject)=>{const reader=new FileReader();reader.onerror=()=>reject(new Error('Datei ist nicht lesbar.'));reader.onload=()=>resolve(String(reader.result).split(',')[1]);reader.readAsDataURL(blob);});}
  function mediaGallery(row,{el,button,load,removeMedia}){
    const assets=row.media??[];
    return el('div',{className:'unikate-media-grid'},
      ...assets.map((asset,index)=>{
        const view={id:asset.id,mime:asset.mime,revision:row.revision,title:row.title+' · Medium '+(index+1)};
        const card=el('div',{className:'unikate-media-card'},el('span',{className:'field-hint',textContent:(asset.mime==='video/mp4'?'Stummer Kurzclip':'Eigenes Foto')+' · '+Math.ceil(asset.bytes/1024)+' KB'}),
          ...window.SpeziellCraft.mediaPreview(view,{el,button,load}),removeMedia?button('Medium entfernen',()=>removeMedia(row,asset)):null);
        card.dataset.unikateMedia=asset.id;return card;
      }));
  }
  function uploadForm(row,{el,runControl,a11y,upload}){
    const input=el('input',{type:'file',name:'media',accept:'image/*,video/mp4,.mp4',required:true});
    const draft=window.SpeziellCraft.draftMedia(input,el,'unikate-media-status-'+row.id);
    const rights=el('input',{type:'checkbox',name:'mediaRights',required:true,className:'craft-checkbox'});
    const submit=el('button',{type:'submit',textContent:'Eigenes Medium hinzufügen'});
    const form=el('form',{className:'unikate-upload'},el('p',{className:'field-hint',textContent:'Bis zu drei Medien pro Unikat, Foto oder stummer MP4-Clip (maximal 4 MB, 12 Sekunden). Änderungen setzen die interne Freigabe zurück.'}),
      el('label',{},'Eigenes Foto oder Video',input),draft.panel,el('label',{className:'craft-rights'},rights,'Ich besitze die Rechte am Medium. Keine fremden Personen- oder Kontaktdaten.'),submit);
    form.dataset.unikateUpload=row.id;a11y.bindForm(form,'Unikat-Medium hinzufügen');
    form.addEventListener('submit',event=>{
      event.preventDefault();return runControl(submit,async()=>{
        if(!rights.checked)throw new Error('Bitte Medienrechte bestätigen.');
        const {file,kind}=await draft.prepare();draft.lock(true);rights.disabled=true;
        try{
          draft.say('Datei wird vorbereitet …','preparing');
          const blob=kind==='image'?await jpeg(file):new Blob([file],{type:'video/mp4'});
          if(blob.size>4*1024*1024)throw new Error('Das vorbereitete Medium überschreitet 4 MB.');
          const encoded=await base64(blob);
          draft.say('Wird übertragen und auf dem Server geprüft …','sending');
          await upload(row,{revision:row.revision,rights:true,mime:blob.type,base64:encoded});
          draft.say('Medium gespeichert. Interne Prüfung erforderlich.','complete');
        }catch(error){draft.say(error.message+' Deine Auswahl bleibt erhalten.','error');throw error;}
        finally{draft.lock(false);rights.disabled=false;}
      });
    });
    return el('details',{className:'unikate-edit unikate-upload-details'},el('summary',{textContent:'Foto oder Video hinzufügen'}),form);
  }
  function listingCard(row,{el,button,runControl,a11y,save,remove,upload,removeMedia,submit,withdraw,pause,load,review,openDetail,openSeller,setFavorite,mode='catalog'}){
    const category=categories.find(([v,label])=>v===row.category)?.[1]??'Unikat';
    const facts=[['Material',row.materials],['Maße',row.dimensions?[row.dimensions.widthMm,row.dimensions.heightMm,row.dimensions.depthMm].join(' × ')+' mm':'Nicht angegeben'],
      ['Stückzahl',row.quantityAvailable+' von '+row.quantityTotal+' verfügbar'],['Übergabe',[row.pickup?'Abholung':null,row.shipping?'Versand':null].filter(Boolean).join(' · ')]];
    const state=liveStatus(el('span',{className:'unikate-draft-badge',textContent:states[row.state]??'Internes Unikat'}));
    const card=el('article',{className:'unikate-card'},el('div',{className:'unikate-card-labels'},el('span',{className:'craft-category',textContent:category}),state),
      el('h3',{textContent:row.title}),el('p',{textContent:row.description}),el('strong',{className:'unikate-price',textContent:money(row.priceCents)}),el('p',{className:'field-hint',textContent:'Testpreis pro Stück · unverbindlich'}),
      el('dl',{className:'unikate-facts'},...facts.flatMap(([label,value])=>[el('dt',{textContent:label}),el('dd',{textContent:value})])),
      el('p',{className:'field-hint',textContent:'Fassung '+row.revision+' · '+(row.pieceKind==='unique'?'Einzelstück':'Kleinserie')}),
      row.quantityAvailable===0?el('p',{className:'field-hint',textContent:'Derzeit nicht verfügbar'}):null,
      mode!=='catalog'&&row.safetyConfirmedAt?el('p',{className:'field-hint',textContent:'Eigenangabe: '+(row.sellerKind==='business'?'gewerblich':'privat')+' · Sicherheit für Fassung '+row.safetyRevision+' bestätigt (keine Zertifizierung)'}):null,
      mode!=='catalog'&&row.reviewReason?el('p',{className:'field-hint',textContent:reviewReasons[row.reviewReason]??'Intern geprüft'}):null,
      mediaGallery(row,{el,button,load,removeMedia:mode==='own'?removeMedia:null}));
    card.dataset.unikateId=row.id;card.dataset.unikateMode=mode;
    if(mode==='own'){
      card.append(el('details',{className:'unikate-edit'},el('summary',{textContent:'Entwurf bearbeiten'}),el('p',{className:'field-hint',textContent:'Jede Änderung, auch am Preis, macht eine neue interne Prüfung erforderlich. Alte Anfragen bleiben unverbindlich und erhalten keine neuen Kontaktdaten.'}),editor(row,{el,runControl,save,a11y})));
      if(row.rightsWithdrawnAt)card.append(liveStatus(el('p',{textContent:'Darstellungsrechte zurückgezogen. Erst nach einer neuen Bestätigung im Entwurf kannst du wieder einreichen.'})));
      else{
        if(row.media.length<3)card.append(uploadForm(row,{el,runControl,a11y,upload}));
        if(row.state==='draft'){
          const rights=el('input',{type:'checkbox',required:true,name:'submitRights',className:'craft-checkbox'});
          const safety=el('input',{type:'checkbox',required:true,name:'safety',className:'craft-checkbox'});
          const kind=el('select',{name:'sellerKind',required:true},el('option',{value:'',textContent:'Bitte auswählen'}),el('option',{value:'private',textContent:'Privat (Eigenangabe)'}),el('option',{value:'business',textContent:'Gewerblich (Eigenangabe)'}));
          const send=el('button',{type:'submit',textContent:'Zur internen Prüfung einreichen',disabled:row.media.length===0});
          const form=el('form',{className:'unikate-submit-review'},el('label',{className:'craft-rights'},rights,'Ich bestätige diese Fassung und alle ausgewählten Medien zur internen Prüfung.'),el('label',{},'Anbieterart',kind),el('label',{className:'craft-rights'},safety,'Ich bestätige: selbst hergestellt, keine verbotenen, gefährlichen oder zurückgerufenen Produkte. Ich bin für die Produktsicherheit verantwortlich, insbesondere bei Leuchten. Die interne Prüfung ist keine rechtliche oder technische Zertifizierung.'),send);
          if(!row.media.length)form.append(el('p',{className:'field-hint',textContent:'Mindestens ein eigenes Medium ist erforderlich.'}));
          form.addEventListener('submit',event=>{event.preventDefault();return runControl(send,async()=>{if(!rights.checked||!safety.checked||!kind.value)throw new Error('Bitte Rechte, Anbieterart und Sicherheit bestätigen.');await submit(row,kind.value);});});
          card.append(form);
        }
        if(row.state==='approved'&&row.quantityAvailable>0&&pause)card.append(button('Anfragen für dieses Stück stoppen',()=>pause(row)));
        card.append(button('Darstellungsrechte zurückziehen',()=>withdraw(row)));
      }
      card.append(button('Privaten Entwurf löschen',()=>remove(row)));
    }else if(mode==='catalog'){
      if(row.seller)card.append(el('p',{className:'field-hint',textContent:'Anbieter: '+row.seller.label+(row.seller.region?' · '+row.seller.region:'')+' (Eigenangabe)'}));
      if(openSeller&&row.seller)card.append(button('Anbieterprofil',()=>openSeller(row.seller.id)));
      if(openDetail)card.append(button('Unikat ansehen',()=>openDetail(row)));
      if(setFavorite){const fav=button(row.saved?'Aus Merkliste entfernen':'Merken',()=>setFavorite(row,!row.saved));fav.dataset.unikateFavorite=row.id;fav.setAttribute('aria-pressed',String(!!row.saved));card.append(fav);}
    }else if(mode==='review'&&!row.rightsWithdrawnAt){
      if(row.state==='pending')card.append(button('Unikat intern freigeben',()=>review(row,true,'reviewed')));
      if(row.state==='pending'||row.state==='approved'){
        const reason=el('select',{className:'unikate-review-reason'},...Object.entries(reviewReasons).filter(([v])=>v!=='owner_withdrawn').map(([value,label])=>el('option',{value,textContent:label})));
        card.append(el('label',{},'Grund für Ausblendung',reason),button('Unikat ausblenden',()=>review(row,false,reason.value)));
      }
    }
    return card;
  }
  function reviewSection({listings},options){
    return options.el('section',{id:'unikate-review-section'},options.el('h2',{textContent:'Unikate intern prüfen'}),options.el('p',{className:'field-hint',textContent:'Nur echte zur Prüfung eingereichte Unikate. Keine öffentliche Veröffentlichung oder Kaufabwicklung.'}),
      options.el('div',{className:'unikate-grid'},...listings.map(row=>listingCard(row,{...options,mode:'review'}))),
      listings.length?null:options.el('p',{textContent:'Keine Unikate zur Prüfung.'}));
  }
  const reportReasons={safety:'Produktsicherheit',restricted:'Unzulässiger Gegenstand',rights_unverified:'Ungeklärte Rechte',privacy:'Datenschutz',misleading:'Irreführende Angaben',other:'Sonstiger Prüfgrund'};
  const reportStates={open:'Offen',reviewed:'Geprüft',hidden:'Unikat ausgeblendet'};
  function reportSection(reports,{el,button,resolve}){
    const panel=el('section',{id:'unikate-reports'},el('h2',{textContent:resolve?'Interne Unikate-Meldungen':'Meine internen Meldungen'}));
    if(!reports.length)panel.append(el('p',{textContent:'Keine Meldungen.'}));
    for(const row of reports){
      const card=el('article',{className:'unikate-card'},el('h3',{textContent:row.listingTitle??'Frühere Fassung (nicht sichtbar)'}),el('p',{textContent:reportReasons[row.reason]+' · Fassung '+row.revision}),liveStatus(el('p',{className:'unikate-report-status',textContent:reportStates[row.status]})));card.dataset.unikateReport=row.id;
      if(resolve&&row.status==='open'){
        card.append(button('Meldung als geprüft abschließen',()=>resolve(row,'reviewed')));
        if(row.listingTitle)card.append(button('Gemeldete Fassung ausblenden',()=>resolve(row,'hide')));
      }
      panel.append(card);
    }return panel;
  }
  function historyPanel(events,drafts,{el}){
    const names={created:'Entwurf angelegt',edited:'Fassung geändert',price_changed:'Preis geändert – erneute Prüfung nötig',media_changed:'Medien geändert',submitted:'Eingereicht',approved:'Intern freigegeben',hidden:'Ausgeblendet',withdrawn:'Rechte zurückgezogen',deleted:'Entwurf gelöscht'};
    return el('details',{id:'unikate-history',className:'unikate-edit'},el('summary',{textContent:'Meine Versions- und Prüfhistorie'}),el('p',{className:'field-hint',textContent:'Die letzten 100 tatsächlichen Änderungen; keine fremden Daten.'}),...events.map(event=>el('p',{className:'field-hint',textContent:(drafts.find(x=>x.id===event.listingId)?.title??'Gelöschtes Stück '+event.listingId.slice(0,8))+' · Fassung '+event.revision+' · '+names[event.event]+' · '+new Date(event.createdAt).toLocaleString('de-DE')+(event.reason?' · '+(reviewReasons[event.reason]??'Intern geprüft'):'')})));
  }
  function sellerEditor(profile,{el,runControl,a11y,saveSeller}){
    const label=el('input',{name:'label',required:true,minLength:3,maxLength:60,value:profile?.label??'Anbieter im internen Test'});
    const region=el('input',{name:'region',maxLength:80,value:profile?.region??'',placeholder:'z. B. Heinsberg'});
    const confirm=el('input',{type:'checkbox',required:true,className:'craft-checkbox'});
    const send=el('button',{type:'submit',textContent:'Anbieternamen speichern'});
    const form=el('form',{id:'unikate-seller-form'},el('p',{className:'field-hint',textContent:'Selbst gewählter Name und grobe Region. Keine E-Mail, Telefonnummer, Adresse oder behauptete Qualifikation. Sichtbar nur, wenn du intern freigegebene Unikate hast.'}),
      el('label',{},'Anbietername',label),el('label',{},'Region (optional)',region),el('label',{className:'craft-rights'},confirm,'Ich möchte diese Angaben im internen Katalog zeigen.'),send);
    a11y.bindForm(form,'Anbieterprofil');
    form.addEventListener('submit',e=>{e.preventDefault();return runControl(send,async()=>{if(!confirm.checked)throw new Error('Bitte die interne Sichtbarkeit bestätigen.');await saveSeller({label:label.value,region:region.value,confirmed:true});});});
    return el('details',{className:'unikate-edit'},el('summary',{textContent:'Mein Anbieterprofil'}),form);
  }
  function catalogPanel(catalog,filters,options){
    const {el,button,runControl,a11y,load,openDetail,openSeller,setFavorite,search,showFavorites,loadMore}=options;
    const favoriteMode=filters.favorite===true;
    const profile=catalog.sellerProfile;
    const panel=el('section',{id:'unikate-catalog'},el('h2',{textContent:favoriteMode?'Meine Unikate-Merkliste':profile?'Unikate von '+profile.label:'Intern freigegebene Unikate'}),
      profile?el('p',{textContent:(profile.region?'Region: '+profile.region+' · ':'')+profile.count+' freigegebene Stücke · Eigenangabe'}):null,
      el('p',{className:'field-hint',textContent:'Nur einzeln geprüfte Einträge. Noch keine Bestellungen oder Zahlungen möglich.'}),
      button(favoriteMode?'Alle Unikate':'Meine Merkliste',()=>favoriteMode?search({}):showFavorites()),
      profile?button('Alle Anbieter',()=>search({})):null);
    if(!favoriteMode){
      const q=el('input',{type:'search',name:'q',maxLength:100,placeholder:'z. B. Tisch Eiche',value:filters.q??''});
      const category=el('select',{name:'category'},el('option',{value:'',textContent:'Alle Kategorien'}),...categories.map(([v,label])=>el('option',{value:v,textContent:label})));category.value=filters.category??'';
      const min=el('input',{name:'min',type:'text',inputMode:'decimal',maxLength:8,value:filters.min==null?'':decimal(Number(filters.min))});
      const max=el('input',{name:'max',type:'text',inputMode:'decimal',maxLength:8,value:filters.max==null?'':decimal(Number(filters.max))});
      const available=el('input',{name:'available',type:'checkbox',checked:filters.available==='1',className:'craft-checkbox'});
      const apply=el('button',{type:'submit',textContent:'Unikate filtern'});
      const form=el('form',{id:'unikate-filter',className:'unikate-editor-grid'},el('label',{},'Was suchst du?',q),el('label',{},'Kategorie',category),el('label',{},'Preis ab (€)',min),el('label',{},'Preis bis (€)',max),el('label',{className:'craft-rights'},available,'Nur verfügbare Stücke'),apply,button('Filter zurücksetzen',()=>search(profile?{seller:profile.id}:{})));
      form.dataset.appliedQuery=filters.q??'';a11y.bindForm(form,'Unikate suchen');
      form.addEventListener('submit',e=>{e.preventDefault();return runControl(apply,async()=>{
        const next={...(profile?{seller:profile.id}:{}),...(q.value.trim()?{q:q.value.trim()}:{}),...(category.value?{category:category.value}:{}),
          ...(min.value.trim()?{min:String(parsePrice(min.value))}:{}),...(max.value.trim()?{max:String(parsePrice(max.value))}:{}),...(available.checked?{available:'1'}:{})};
        if(next.min!==undefined&&next.max!==undefined&&Number(next.min)>Number(next.max))throw new Error('Der Mindestpreis darf den Höchstpreis nicht überschreiten.');
        await search(next);
      });});
      panel.append(form);
    }
    const grid=el('div',{className:'unikate-grid',id:'unikate-catalog-grid'}),count=el('p',{className:'field-hint'});count.setAttribute('role','status');
    let cursor=catalog.nextCursor??null;const seen=new Set();
    function append(items){for(const row of items){if(seen.has(row.id))continue;seen.add(row.id);grid.append(listingCard(row,{el,button,load,openDetail,openSeller,setFavorite,mode:'catalog'}));}count.textContent=seen.size?seen.size+' Stücke angezeigt'+(cursor?' · weitere verfügbar':''):'Keine passenden intern freigegebenen Unikate.';}
    append(catalog.listings??[]);
    const more=button('Weitere Unikate laden',async()=>{if(!cursor)return;const next=await loadMore(cursor);if(!panel.isConnected||!next)return;cursor=next.nextCursor;append(next.listings);more.hidden=!cursor;});
    more.hidden=!cursor;
    panel.append(count,grid,more);return panel;
  }
  function inquiryPanel(inquiries,{el,button,runControl,a11y,grant,revoke,withdrawInquiry}){
    const panel=el('section',{id:'unikate-inquiries'},el('h2',{textContent:'Meine unverbindlichen Unikate-Anfragen'}),
      el('p',{className:'field-hint',textContent:'Nur die beteiligten Konten sehen eine Anfrage. Es erfolgt keine Bestellung, keine Zahlung und kein externer Nachrichtenversand.'}));
    if(!inquiries.length)panel.append(el('p',{className:'empty-state',textContent:'Noch keine Unikate-Anfragen.'}));
    for(const row of inquiries){
      const card=el('article',{className:'unikate-inquiry'},el('span',{className:'craft-category',textContent:row.direction==='buyer'?'Ausgehende Anfrage':'Eingegangene Anfrage'}),
        el('h3',{textContent:row.listingTitle??'Nicht mehr sichtbares Unikat'}),el('p',{textContent:row.message}),
        el('p',{className:'field-hint',textContent:'Unverbindliche Preisidee: '+money(row.referencePriceCents)+' · Fassung '+row.listingRevision}),
        el('p',{textContent:row.state==='withdrawn'?'Anfrage zurückgezogen':row.listingAvailable?'Anfrage offen':'Eintrag nicht mehr verfügbar'}),
        liveStatus(el('p',{className:'unikate-contact-state',textContent:row.contactGranted?'Kontaktfreigabe erteilt.':'Keine Kontaktfreigabe.'})));
      card.dataset.unikateInquiry=row.id;
      if(row.contactGranted&&row.contact){
        card.append(el('div',{className:'unikate-contact'},el('p',{textContent:[row.contact.name,row.contact.email,row.contact.phone].filter(Boolean).join(' · ')})));
      }
      if(row.direction==='buyer'&&row.state==='open'){
        if(row.contactGranted)card.append(button('Kontaktfreigabe widerrufen',()=>revoke(row)));
        else if(row.listingAvailable){
          const name=el('input',{name:'name',maxLength:80}),email=el('input',{name:'email',type:'email',required:true,maxLength:254}),phone=el('input',{name:'phone',type:'tel',maxLength:40});
          const confirm=el('input',{type:'checkbox',required:true,className:'craft-checkbox',name:'confirmed'});
          const send=el('button',{type:'submit',textContent:'Kontakt nur diesem Anbieter freigeben'});
          const f=el('form',{className:'unikate-contact-form'},el('p',{className:'field-hint',textContent:'Nur deine selbst eingegebenen Kontaktdaten werden dem Anbieter für diese Anfrage gezeigt. Kein externer Versand. Später widerrufbar.'}),
            el('label',{},'Name (optional)',name),el('label',{},'Eigene E-Mail',email),el('label',{},'Telefon (optional)',phone),el('label',{className:'craft-rights'},confirm,'Ich erteile diesem Anbieter ausdrücklich Kontaktfreigabe.'),send);
          a11y.bindForm(f,'Kontaktfreigabe');
          f.addEventListener('submit',e=>{e.preventDefault();return runControl(send,async()=>{if(!confirm.checked)throw new Error('Bitte Kontaktfreigabe bestätigen.');await grant(row,{granted:true,name:name.value,email:email.value,phone:phone.value,confirmed:true});});});
          card.append(el('details',{className:'unikate-edit'},el('summary',{textContent:'Freiwillig Kontakt freigeben'}),f));
        }
        card.append(button('Anfrage zurückziehen',()=>withdrawInquiry(row)));
      }
      panel.append(card);
    }
    return panel;
  }
  function detail(row,{el,button,runControl,a11y,load,openSeller,setFavorite,request,report,back}){
    const panel=el('section',{id:'unikate-detail'},el('h2',{textContent:'Unikat im Detail'}),button('Zurück zum Unikate-Katalog',back),
      listingCard(row,{el,button,load,openSeller,setFavorite,mode:'catalog'}));
    if(!row.mine&&row.quantityAvailable>0){
      const message=el('textarea',{name:'message',required:true,minLength:10,maxLength:600,rows:4,placeholder:'Was möchtest du über das Stück wissen? Keine Kontaktdaten.'});
      const confirm=el('input',{name:'confirmed',type:'checkbox',required:true,className:'craft-checkbox'});
      const send=el('button',{type:'submit',textContent:'Unverbindlich anfragen'});
      const f=el('form',{id:'unikate-inquiry-form'},el('h3',{textContent:'Frage zu diesem Unikat'}),el('label',{},'Deine Nachricht an den Anbieter',message),
        el('label',{className:'craft-rights'},confirm,'Ich stelle nur eine unverbindliche interne Anfrage. Kein Kauf, keine Zahlung und keine automatische Kontaktfreigabe.'),send);
      const clientRequestId=crypto.randomUUID();a11y.bindForm(f,'Unverbindliche Anfrage');
      f.addEventListener('submit',e=>{e.preventDefault();return runControl(send,async()=>{if(!confirm.checked)throw new Error('Bitte unverbindliche Anfrage bestätigen.');await request({listingId:row.id,revision:row.revision,clientRequestId,message:message.value,confirmed:true});});});
      panel.append(f);
    }
    if(!row.mine){
      const reason=el('select',{name:'reason',required:true},el('option',{value:'',textContent:'Bitte auswählen'}),...Object.entries(reportReasons).map(([value,label])=>el('option',{value,textContent:label})));
      const confirmed=el('input',{name:'confirmed',type:'checkbox',required:true,className:'craft-checkbox'}),send=el('button',{type:'submit',textContent:'Intern melden'});
      const form=el('form',{id:'unikate-report-form'},el('h3',{textContent:'Unikat intern melden'}),el('label',{},'Prüfgrund',reason),el('label',{className:'craft-rights'},confirmed,'Ich bitte um interne Prüfung dieser Fassung. Keine Nachricht an den Anbieter.'),send);
      a11y.bindForm(form,'Interne Meldung');form.addEventListener('submit',e=>{e.preventDefault();return runControl(send,async()=>{if(!confirmed.checked||!reason.value)throw new Error('Bitte Prüfgrund und Meldung bestätigen.');await report({listingId:row.id,revision:row.revision,reason:reason.value,confirmed:true});});});panel.append(form);
    }
    return [panel];
  }
  function page({drafts,limit,catalog,profile,inquiries=[],reports=[],events=[],filters={}},{el,button,runControl,a11y,save,remove,upload,removeMedia,submit,withdraw,pause,load,back,...extra}){
    const hero=el('section',{className:'unikate-hero'},
      el('p',{className:'eyebrow',textContent:'Handgemacht · einzigartig'}),
      el('h1',{textContent:'Unikate'}),
      el('p',{textContent:'Ein Tisch aus deiner Werkstatt, eine außergewöhnliche Leuchte oder etwas ganz Eigenes.'}),
      el('div',{className:'unikate-categories'},...categories.slice(0,5).map(([,label])=>el('span',{textContent:label}))),
      el('p',{className:'unikate-scope',textContent:'Interner Testbereich. Noch keine veröffentlichten Verkaufsangebote oder Bestellungen; es wird nichts bezahlt.'}),
      button('Zurück zur Startseite',back));
    const panel=el('section',{className:'unikate-own'},el('h2',{textContent:'Meine privaten Unikate-Entwürfe'}),
      el('p',{className:'field-hint',textContent:drafts.length+' von '+limit+' eigenen Entwürfen und Einreichungen. Entwürfe bleiben privat; nur geprüfte Stücke erscheinen im internen Katalog.'}));
    const counts=[['draft','Entwürfe'],['pending','In Prüfung'],['approved','Intern sichtbar'],['hidden','Ausgeblendet']];
    panel.append(el('div',{className:'unikate-status-summary',id:'unikate-owner-summary'},...counts.map(([state,label])=>el('div',{className:'unikate-status-cell'},el('strong',{textContent:String(drafts.filter(r=>r.state===state).length)}),el('span',{textContent:label})))));
    panel.append(sellerEditor(profile,{el,runControl,a11y,saveSeller:extra.saveSeller}));
    panel.append(el('details',{className:'unikate-edit',id:'unikate-new',open:drafts.length===0},
      el('summary',{textContent:'Neues selbstgemachtes Stück anlegen'}),editor(null,{el,runControl,save,a11y})));
    if(!drafts.length)panel.append(el('div',{className:'empty-state',textContent:'Du hast noch keine Entwürfe. Lege dein erstes eigenes Stück an.'}));
    const grid=el('div',{className:'unikate-grid',id:'unikate-drafts'},...drafts.map(row=>listingCard(row,{el,button,runControl,a11y,save,remove,upload,removeMedia,submit,withdraw,pause,load,mode:'own'})));
    panel.append(grid,historyPanel(events,drafts,{el}));
    const preview=catalogPanel(catalog??{listings:[]},filters,{el,button,runControl,a11y,load,...extra});
    return [hero,preview,panel,inquiryPanel(inquiries,{el,button,runControl,a11y,...extra}),reportSection(reports,{el,button})];
  }
  window.SpeziellUnikate=Object.freeze({categories,page,detail,reviewSection,reportSection,parsePrice});
})();
