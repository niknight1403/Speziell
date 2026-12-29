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
    const id=editing?row.id:'new';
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
  function page({drafts,limit},{el,button,runControl,a11y,save,remove,back}){
    const hero=el('section',{className:'unikate-hero'},
      el('p',{className:'eyebrow',textContent:'Handgemacht · einzigartig'}),
      el('h1',{textContent:'Unikate'}),
      el('p',{textContent:'Ein Tisch aus deiner Werkstatt, eine außergewöhnliche Leuchte oder etwas ganz Eigenes.'}),
      el('div',{className:'unikate-categories'},...categories.slice(0,5).map(([,label])=>el('span',{textContent:label}))),
      el('p',{className:'unikate-scope',textContent:'Interner Testbereich. Noch keine veröffentlichten Verkaufsangebote oder Bestellungen; es wird nichts bezahlt.'}),
      button('Zurück zur Startseite',back));
    const panel=el('section',{className:'unikate-own'},el('h2',{textContent:'Meine privaten Unikate-Entwürfe'}),
      el('p',{className:'field-hint',textContent:drafts.length+' von '+limit+' Entwürfen · ausschließlich für dein Konto sichtbar. Keine Adressen, Telefonnummern oder Kundendaten eintragen.'}));
    const create=el('details',{className:'unikate-edit',id:'unikate-new',open:drafts.length===0},
      el('summary',{textContent:'Neues selbstgemachtes Stück anlegen'}),editor(null,{el,runControl,save,a11y}));
    panel.append(create);
    if(!drafts.length)panel.append(el('div',{className:'empty-state',textContent:'Du hast noch keine Entwürfe. Lege dein erstes eigenes Stück an.'}));
    const grid=el('div',{className:'unikate-grid',id:'unikate-drafts'});
    for(const row of drafts){
      const category=categories.find(([v])=>v===row.category)?.[1]??'Unikat';
      const facts=[['Material',row.materials],['Maße',row.dimensions?[row.dimensions.widthMm,row.dimensions.heightMm,row.dimensions.depthMm].join(' × ')+' mm':'Nicht angegeben'],
        ['Stückzahl',row.quantityAvailable+' von '+row.quantityTotal+' verfügbar'],['Übergabe',[row.pickup?'Abholung':null,row.shipping?'Versand':null].filter(Boolean).join(' · ')]];
      const details=el('details',{className:'unikate-edit'},el('summary',{textContent:'Entwurf bearbeiten'}),editor(row,{el,runControl,save,a11y}));
      const card=el('article',{className:'unikate-card'},el('div',{className:'unikate-card-labels'},el('span',{className:'craft-category',textContent:category}),el('span',{className:'unikate-draft-badge',textContent:'Privater Entwurf'})),
        el('h3',{textContent:row.title}),el('p',{textContent:row.description}),el('strong',{className:'unikate-price',textContent:money(row.priceCents)}),el('p',{className:'field-hint',textContent:'Testpreis pro Stück · unverbindlich'}),
        el('dl',{className:'unikate-facts'},...facts.flatMap(([label,value])=>[el('dt',{textContent:label}),el('dd',{textContent:value})])),
        el('p',{className:'field-hint',textContent:'Fassung '+row.revision+' · '+(row.pieceKind==='unique'?'Einzelstück':'Kleinserie')}),
        details,button('Privaten Entwurf löschen',()=>remove(row)));
      card.dataset.unikateId=row.id;grid.append(card);
    }
    panel.append(grid);return [hero,panel];
  }
  window.SpeziellUnikate=Object.freeze({categories,page,parsePrice});
})();
