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
  const reviewReasons={rights_unverified:'Rechte nicht geklärt',privacy:'Datenschutz',quality:'Darstellung unzureichend',other:'Sonstiger Prüfgrund',owner_withdrawn:'Darstellungsrechte zurückgezogen'};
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
  function listingCard(row,{el,button,runControl,a11y,save,remove,upload,removeMedia,submit,withdraw,load,review,mode='catalog'}){
    const category=categories.find(([v])=>v===row.category)?.[1]??'Unikat';
    const facts=[['Material',row.materials],['Maße',row.dimensions?[row.dimensions.widthMm,row.dimensions.heightMm,row.dimensions.depthMm].join(' × ')+' mm':'Nicht angegeben'],
      ['Stückzahl',row.quantityAvailable+' von '+row.quantityTotal+' verfügbar'],['Übergabe',[row.pickup?'Abholung':null,row.shipping?'Versand':null].filter(Boolean).join(' · ')]];
    const card=el('article',{className:'unikate-card'},el('div',{className:'unikate-card-labels'},el('span',{className:'craft-category',textContent:category}),el('span',{className:'unikate-draft-badge',textContent:states[row.state]??'Internes Unikat'})),
      el('h3',{textContent:row.title}),el('p',{textContent:row.description}),el('strong',{className:'unikate-price',textContent:money(row.priceCents)}),el('p',{className:'field-hint',textContent:'Testpreis pro Stück · unverbindlich'}),
      el('dl',{className:'unikate-facts'},...facts.flatMap(([label,value])=>[el('dt',{textContent:label}),el('dd',{textContent:value})])),
      el('p',{className:'field-hint',textContent:'Fassung '+row.revision+' · '+(row.pieceKind==='unique'?'Einzelstück':'Kleinserie')}),
      row.quantityAvailable===0?el('p',{className:'field-hint',textContent:'Derzeit nicht verfügbar'}):null,
      mode!=='catalog'&&row.reviewReason?el('p',{className:'field-hint',textContent:reviewReasons[row.reviewReason]??'Intern geprüft'}):null,
      mediaGallery(row,{el,button,load,removeMedia:mode==='own'?removeMedia:null}));
    card.dataset.unikateId=row.id;card.dataset.unikateMode=mode;
    if(mode==='own'){
      card.append(el('details',{className:'unikate-edit'},el('summary',{textContent:'Entwurf bearbeiten'}),editor(row,{el,runControl,save,a11y})));
      if(row.rightsWithdrawnAt)card.append(el('p',{textContent:'Darstellungsrechte zurückgezogen. Erst nach einer neuen Bestätigung im Entwurf kannst du wieder einreichen.'}));
      else{
        if(row.media.length<3)card.append(uploadForm(row,{el,runControl,a11y,upload}));
        if(row.state==='draft'){
          const rights=el('input',{type:'checkbox',required:true,name:'submitRights',className:'craft-checkbox'});
          const send=el('button',{type:'submit',textContent:'Zur internen Prüfung einreichen',disabled:row.media.length===0});
          const form=el('form',{className:'unikate-submit-review'},el('label',{className:'craft-rights'},rights,'Ich bestätige diese Fassung und alle ausgewählten Medien zur internen Prüfung.'),send);
          if(!row.media.length)form.append(el('p',{className:'field-hint',textContent:'Mindestens ein eigenes Medium ist erforderlich.'}));
          form.addEventListener('submit',event=>{event.preventDefault();return runControl(send,async()=>{if(!rights.checked)throw new Error('Bitte Rechte bestätigen.');await submit(row);});});
          card.append(form);
        }
        card.append(button('Darstellungsrechte zurückziehen',()=>withdraw(row)));
      }
      card.append(button('Privaten Entwurf löschen',()=>remove(row)));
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
  function page({drafts,limit,catalog},{el,button,runControl,a11y,save,remove,upload,removeMedia,submit,withdraw,load,back}){
    const hero=el('section',{className:'unikate-hero'},
      el('p',{className:'eyebrow',textContent:'Handgemacht · einzigartig'}),
      el('h1',{textContent:'Unikate'}),
      el('p',{textContent:'Ein Tisch aus deiner Werkstatt, eine außergewöhnliche Leuchte oder etwas ganz Eigenes.'}),
      el('div',{className:'unikate-categories'},...categories.slice(0,5).map(([,label])=>el('span',{textContent:label}))),
      el('p',{className:'unikate-scope',textContent:'Interner Testbereich. Noch keine veröffentlichten Verkaufsangebote oder Bestellungen; es wird nichts bezahlt.'}),
      button('Zurück zur Startseite',back));
    const panel=el('section',{className:'unikate-own'},el('h2',{textContent:'Meine privaten Unikate-Entwürfe'}),
      el('p',{className:'field-hint',textContent:drafts.length+' von '+limit+' eigenen Entwürfen und Einreichungen. Entwürfe bleiben privat; nur geprüfte Stücke erscheinen im internen Katalog. Keine Adressen, Telefonnummern oder Kundendaten eintragen.'}));
    panel.append(el('details',{className:'unikate-edit',id:'unikate-new',open:drafts.length===0},
      el('summary',{textContent:'Neues selbstgemachtes Stück anlegen'}),editor(null,{el,runControl,save,a11y})));
    if(!drafts.length)panel.append(el('div',{className:'empty-state',textContent:'Du hast noch keine Entwürfe. Lege dein erstes eigenes Stück an.'}));
    const grid=el('div',{className:'unikate-grid',id:'unikate-drafts'},...drafts.map(row=>listingCard(row,{el,button,runControl,a11y,save,remove,upload,removeMedia,submit,withdraw,load,mode:'own'})));
    panel.append(grid);
    const listings=catalog?.listings??[];
    const preview=el('section',{id:'unikate-catalog'},el('h2',{textContent:'Intern freigegebene Unikate'}),el('p',{className:'field-hint',textContent:'Nur einzeln geprüfte Einträge. Noch keine Bestellungen oder Zahlungen möglich.'}),
      el('div',{className:'unikate-grid'},...listings.map(row=>listingCard(row,{el,button,load,mode:'catalog'}))),
      listings.length?null:el('p',{className:'empty-state',textContent:'Noch keine intern freigegebenen Unikate.'}),
      catalog?.more?el('p',{className:'field-hint',textContent:'Weitere freigegebene Stücke sind vorhanden. Diese Vorschau zeigt höchstens 24.'}):null);
    return [hero,panel,preview];
  }
  window.SpeziellUnikate=Object.freeze({categories,page,reviewSection,parsePrice});
})();
