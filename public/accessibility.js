'use strict';
// Local UI-only accessibility helpers, no network or data storage.
(function(){
  let serial=0;
  const unique=(prefix)=>'a11y-'+prefix+'-'+(++serial);
  function focus(node,preventScroll=false){
    if(!node||!node.isConnected)return;
    if(!node.matches('a,button,input,select,textarea,summary,[tabindex]'))node.tabIndex=-1;
    node.focus({preventScroll});
  }
  function focusHeading(root){
    if(!root?.isConnected)return;
    const heading=root.querySelector('h1,h2,h3')||root;
    heading.classList.add('view-heading');
    focus(heading);
  }
  function announce(region,text,error=false,moveFocus=error) {
    region.dataset.kind=error?'error':'status';
    region.textContent=text;
    if(text&&moveFocus)focus(region);
  }
  function invalidText(input){
    const v=input.validity;
    if(v.valueMissing)return input.type==='file'?'Bitte wähle eine Datei aus.':'Bitte fülle dieses Feld aus.';
    if(v.typeMismatch)return input.type==='email'?'Bitte gib eine gültige E-Mail-Adresse ein.':'Bitte prüfe das Format.';
    if(v.tooShort)return 'Bitte gib mindestens '+input.minLength+' Zeichen ein.';
    if(v.tooLong)return 'Bitte gib höchstens '+input.maxLength+' Zeichen ein.';
    if(v.rangeUnderflow)return 'Der Wert muss mindestens '+input.min+' sein.';
    if(v.rangeOverflow)return 'Der Wert darf höchstens '+input.max+' sein.';
    if(v.badInput||v.stepMismatch)return 'Bitte gib eine gültige Zahl ein.';
    return 'Bitte prüfe deine Eingabe.';
  }
  function clearInvalid(input){
    const id=input.dataset.a11yError;
    if(!id)return;
    document.getElementById(id)?.remove();
    const ids=(input.getAttribute('aria-describedby')||'').split(/\s+/).filter(x=>x&&x!==id);
    if(ids.length)input.setAttribute('aria-describedby',ids.join(' '));else input.removeAttribute('aria-describedby');
    if(input.getAttribute('aria-errormessage')===id)input.removeAttribute('aria-errormessage');
    input.removeAttribute('aria-invalid');delete input.dataset.a11yError;
  }
  function prepare(root){
    for(const section of root.querySelectorAll('section')){
      const heading=section.querySelector(':scope > h1,:scope > h2');
      if(!heading)continue;
      if(!heading.id)heading.id=unique('heading');
      section.setAttribute('aria-labelledby',heading.id);
      for(const form of section.querySelectorAll('form')){
        const action=form.querySelector('button[type=submit]')?.textContent.trim();
        if(action)form.setAttribute('aria-label',heading.textContent.trim()+' – '+action);
      }
      for(const button of section.querySelectorAll('button')){
        if(!button.hasAttribute('aria-describedby'))button.setAttribute('aria-describedby',heading.id);
      }
    }
  }
  function bindForm(form,label){
    form.setAttribute('aria-label',label);
    for(const input of form.querySelectorAll('input,select,textarea')){
      const wrapper=input.closest('label');
      if(wrapper){
        if(!input.id)input.id=unique('field');
        wrapper.htmlFor=input.id;
      }
    }
    form.addEventListener('invalid',event=>{
      const input=event.target;
      if(!input.validity||input.validity.valid)return;
      clearInvalid(input);
      const error=document.createElement('span');
      error.id=unique('error');error.className='field-error';error.textContent=invalidText(input);
      // Link actual invalid control to its own inline message; native browser
      // validation keeps keyboard focus and refuses the invalid submission.
      (input.closest('label')||input).insertAdjacentElement('afterend',error);
      input.dataset.a11yError=error.id;
      input.setAttribute('aria-invalid','true');
      input.setAttribute('aria-errormessage',error.id);
      input.setAttribute('aria-describedby',[input.getAttribute('aria-describedby'),error.id].filter(Boolean).join(' '));
    },true);
    for(const event of ['input','change'])form.addEventListener(event,e=>{if(e.target.validity)clearInvalid(e.target);});
    return form;
  }
  function restore(trigger,hadFocus){
    if(hadFocus&&trigger.isConnected&&!trigger.disabled&&document.activeElement===document.body)focus(trigger,true);
  }
  window.SpeziellA11y=Object.freeze({focus,focusHeading,announce,prepare,bindForm,restore});
})();
