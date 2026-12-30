const check = (condition, code) => {
  if (!condition) throw new Error(code);
};

function contrastAuditExpression(scopes) {
  return `(()=>{
    const scopes=${JSON.stringify(scopes)};
    const parseColor=value=>{
      if(value==='transparent')return [0,0,0,0];
      const match=/^rgba?\\((.*)\\)$/.exec(value.trim());
      if(!match)return null;
      const parts=match[1].split(/[\\s,\\/]+/).filter(Boolean);
      if(parts.length<3)return null;
      const channel=part=>part.endsWith('%')?Number(part.slice(0,-1))*2.55:Number(part);
      const rgb=parts.slice(0,3).map(channel);
      const alpha=parts[3]===undefined?1:(parts[3].endsWith('%')?Number(parts[3].slice(0,-1))/100:Number(parts[3]));
      return rgb.every(Number.isFinite)&&Number.isFinite(alpha)?[...rgb,Math.max(0,Math.min(1,alpha))]:null;
    };
    const blend=(top,bottom)=>{
      const a=top[3],outA=a+bottom[3]*(1-a);
      if(outA===0)return [0,0,0,0];
      return [0,1,2].map(index=>(top[index]*a+bottom[index]*bottom[3]*(1-a))/outA).concat(outA);
    };
    const selectorFor=node=>{
      const parts=[];
      while(node&&node.nodeType===1&&node!==document.body){
        let part=node.tagName.toLowerCase();
        if(node.id){parts.unshift('#'+CSS.escape(node.id));break;}
        const classes=Array.from(node.classList).filter(Boolean).slice(0,3);
        if(classes.length)part+='.'+classes.map(value=>CSS.escape(value)).join('.');
        const parent=node.parentElement;
        if(parent){const peers=Array.from(parent.children).filter(item=>item.tagName===node.tagName);if(peers.length>1)part+=':nth-of-type('+(peers.indexOf(node)+1)+')';}
        parts.unshift(part);node=parent;
      }
      return parts.join(' > ')||'body';
    };
    const effectiveBackground=node=>{
      let color=[255,255,255,1];
      for(let current=node;current&&current.nodeType===1;current=current.parentElement){
        const style=getComputedStyle(current);
        if(style.backgroundImage!=='none')return {image:selectorFor(current),color:null};
        const layer=parseColor(style.backgroundColor);
        if(!layer)return {unmeasured:selectorFor(current),color:null};
        if(layer[3]>0)color=blend(layer,color);
        if(layer[3]>=0.999)return {color};
      }
      return {color};
    };
    const luminance=color=>{
      const linear=value=>{const channel=value/255;return channel<=0.04045?channel/12.92:((channel+0.055)/1.055)**2.4;};
      return 0.2126*linear(color[0])+0.7152*linear(color[1])+0.0722*linear(color[2]);
    };
    const ratio=(foreground,background)=>{const values=[luminance(foreground),luminance(background)].sort((a,b)=>b-a);return (values[0]+0.05)/(values[1]+0.05);};
    const visible=node=>{
      if(!node||!node.getClientRects().length||node.closest('[hidden],[aria-hidden=true]'))return false;
      for(let current=node;current&&current.nodeType===1;current=current.parentElement){const style=getComputedStyle(current);if(style.display==='none'||style.visibility!=='visible'||Number(style.opacity)===0)return false;}
      return true;
    };
    const all=new Set();
    for(const selector of scopes){const root=document.querySelector(selector);if(root){all.add(root);root.querySelectorAll('*').forEach(node=>all.add(node));}}
    const samples=[],components=[],skipped=[];
    for(const node of all){
      if(!visible(node))continue;
      const direct=Array.from(node.childNodes).filter(item=>item.nodeType===Node.TEXT_NODE&&item.nodeValue.trim()).map(item=>item.nodeValue.trim()).join(' ');
      const control=['INPUT','TEXTAREA','SELECT'].includes(node.tagName);
      if(!direct&&!control)continue;
      if(control&&node.matches(':disabled'))continue;
      const style=getComputedStyle(node),background=effectiveBackground(node),selector=selectorFor(node);
      if(background.image){skipped.push({selector,imageBackground:background.image});continue;}
      if(!background.color){samples.push({selector,unmeasured:background.unmeasured??'background'});continue;}
      const foreground=parseColor(style.color);
      if(!foreground){samples.push({selector,unmeasured:'foreground:'+style.color});continue;}
      const blended=foreground[3]<1?blend(foreground,background.color):foreground;
      const size=parseFloat(style.fontSize),weight=Number(style.fontWeight)||400;
      const minimum=(size>=24||(size>=18.66&&weight>=700))?3:4.5;
      const measured=ratio(blended,background.color);
      samples.push({selector,tag:node.tagName.toLowerCase(),foreground:style.color,background:'rgb('+background.color.slice(0,3).map(Math.round).join(', ')+')',ratio:Number(measured.toFixed(2)),minimum,pass:measured+1e-8>=minimum});
      if(control&&!node.matches('input[type=checkbox],input[type=radio]')){
        const width=parseFloat(style.borderTopWidth),border=parseColor(style.borderTopColor),outside=effectiveBackground(node.parentElement);
        if(style.borderTopStyle!=='none'&&width>0){
          if(!border||!outside.color)components.push({selector,unmeasured:outside.image?('image:'+outside.image):(outside.unmeasured??'border/background')});
          else{
            const innerBorder=border[3]<1?blend(border,background.color):border;
            const outerBorder=border[3]<1?blend(border,outside.color):border;
            const insideRatio=ratio(innerBorder,background.color),outsideRatio=ratio(outerBorder,outside.color),minimum=3;
            components.push({selector,border:style.borderTopColor,insideRatio:Number(insideRatio.toFixed(2)),outsideRatio:Number(outsideRatio.toFixed(2)),minimum,pass:insideRatio+1e-8>=minimum&&outsideRatio+1e-8>=minimum});
          }
        }
      }
    }
    return {samples,components,skipped};
  })()`;
}

async function audit(browser, label, scopes) {
  const report = await browser.evaluate(contrastAuditExpression(scopes));
  check(report && Array.isArray(report.samples) && Array.isArray(report.components) && Array.isArray(report.skipped), `S103_${label}_AUDIT_SHAPE_INVALID`);
  const textFailures = report.samples.filter(sample => sample.pass === false || sample.unmeasured);
  const componentFailures = report.components.filter(sample => sample.pass === false || sample.unmeasured);
  if (textFailures.length || componentFailures.length) {
    const textDetails = textFailures.map(sample => sample.unmeasured
      ? `${sample.selector}: unmeasured ${sample.unmeasured}`
      : `${sample.selector}: ${sample.foreground} on ${sample.background} = ${sample.ratio}:1; minimum ${sample.minimum}:1`);
    const componentDetails = componentFailures.map(sample => sample.unmeasured
      ? `${sample.selector}: unmeasured component border ${sample.unmeasured}`
      : `${sample.selector}: border ${sample.border}, ${sample.insideRatio}:1 against field fill and ${sample.outsideRatio}:1 against surrounding surface; minimum ${sample.minimum}:1`);
    const details = [...textDetails, ...componentDetails].join(' | ');
    throw new Error(`S103_CONTRAST_FAILURE_${label}: ${details}`);
  }
  check(report.samples.length >= 8, `S103_${label}_COVERAGE_TOO_SMALL`);
  return report;
}

async function injectStudioFixtures(browser) {
  const result = await browser.evaluate(`(()=>{
    const root=document.querySelector('#main');if(!root)return false;
    document.getElementById('s103-contrast-fixtures')?.remove();
    const fixture=document.createElement('section');fixture.id='s103-contrast-fixtures';
    const heading=document.createElement('h2');heading.textContent='S103 synthetische Statusfarben';fixture.append(heading);
    for(const [state,label] of [['available_local','Lokal verfügbar'],['not_configured','Nicht eingerichtet'],['disabled','Deaktiviert'],['blocked','Blockiert'],['configured_unverified','Konfiguriert ungeprüft'],['unknown','Nicht geprüft']]){
      const card=document.createElement('article');card.className='center-capability';card.dataset.controlState=state;
      const title=document.createElement('h4');title.textContent='Synthetische Fähigkeit';
      const status=document.createElement('p');status.className='center-state';status.textContent=label;
      card.append(title,status);fixture.append(card);
    }
    for(const [state,label] of [['queued','Wartet'],['draft_ready','Entwurf bereit'],['reviewed','Intern geprüft'],['paused','Pausiert'],['blocked','Quelle gesperrt'],['stopped','Gestoppt']]){
      const card=document.createElement('article');card.className='center-work-card';card.dataset.controlWorkState=state;
      const status=document.createElement('p');status.className='center-work-state';status.textContent=label;card.append(status);fixture.append(card);
    }
    root.append(fixture);
    const message=document.getElementById('message');if(!message)return false;
    message.classList.add('error');message.dataset.kind='error';message.textContent='S103 synthetischer Studio-Fehlerstatus';
    return true;
  })()`);
  check(result === true, 'S103_STUDIO_FIXTURE_FAILED');
}

async function injectAppLoginFixtures(browser) {
  const result = await browser.evaluate(`(()=>{
    const email=document.querySelector('#entry input[type=email]');
    const msg=document.getElementById('msg');
    const warning=document.getElementById('legal-warning');
    if(!email||!msg||!warning)return false;
    msg.dataset.kind='error';msg.textContent='S103 synthetischer App-Fehlerstatus';
    warning.hidden=false;
    email.setAttribute('aria-invalid','true');email.setAttribute('aria-describedby','s103-app-field-error');
    document.getElementById('s103-app-field-error')?.remove();
    const error=document.createElement('span');error.id='s103-app-field-error';error.className='field-error';error.textContent='S103 synthetischer Feldfehler';email.insertAdjacentElement('afterend',error);
    return true;
  })()`);
  check(result === true, 'S103_APP_LOGIN_FIXTURE_FAILED');
}

async function injectAppStatusFixtures(browser) {
  const result = await browser.evaluate(`(()=>{
    const root=document.querySelector('#view');if(!root)return false;
    document.getElementById('s103-contrast-fixtures')?.remove();
    const fixture=document.createElement('section');fixture.id='s103-contrast-fixtures';
    const heading=document.createElement('h2');heading.textContent='S103 synthetische Statusfarben';fixture.append(heading);
    for(const [phase,label] of [['error','Fehler'],['ready','Bereit'],['complete','Abgeschlossen'],['sending','Wird vorbereitet'],['preparing','Vorbereitung']]){
      const draft=document.createElement('article');draft.className='craft-draft';
      const status=document.createElement('p');status.className='craft-draft-status';status.dataset.phase=phase;status.textContent=label;draft.append(status);fixture.append(draft);
    }
    const preview=document.createElement('p');preview.className='craft-preview-state';preview.dataset.phase='error';preview.textContent='Synthetischer Vorschaufehler';fixture.append(preview);
    root.append(fixture);
    const msg=document.getElementById('msg');if(!msg)return false;
    msg.dataset.kind='error';msg.textContent='S103 synthetischer App-Fehlerstatus';
    return true;
  })()`);
  check(result === true, 'S103_APP_STATUS_FIXTURE_FAILED');
}

export async function testContrast(browser, account, waitFor) {
  check(browser && account && typeof waitFor === 'function', 'S103_TEST_ARGUMENTS_INVALID');

  const backToAdmin = await browser.evaluate(`(()=>{const button=Array.from(document.querySelectorAll('button')).find(node=>node.textContent.trim()==='Zurück zur Studio-Verwaltung');if(!button)return false;button.click();return true;})()`);
  check(backToAdmin === true, 'S103_STUDIO_ADMIN_RETURN_MISSING');
  await waitFor(() => browser.visible('#control-center'), 'S103_STUDIO_ADMIN_NOT_READY');
  await injectStudioFixtures(browser);
  const studioAdmin = await audit(browser, 'STUDIO_ADMIN', ['#main', '#message']);
  const studioStates = await browser.evaluate(`(()=>({capabilities:Array.from(document.querySelectorAll('#s103-contrast-fixtures .center-capability')).map(node=>node.dataset.controlState),work:Array.from(document.querySelectorAll('#s103-contrast-fixtures .center-work-card')).map(node=>node.dataset.controlWorkState)}))()`);
  check(studioStates.capabilities.length === 6 && studioStates.work.length === 6, 'S103_STUDIO_STATUS_COVERAGE_INVALID');

  await browser.logout('studio-token');
  await browser.evaluate("sessionStorage.removeItem('token');true");
  await browser.go('/');
  await waitFor(() => browser.visible('#entry input[type=email]'), 'S103_APP_LOGIN_NOT_READY');
  await injectAppLoginFixtures(browser);
  const appLogin = await audit(browser, 'APP_LOGIN', ['header', '.legal-nav', '#legal-warning', '#msg', '#view']);
  check(appLogin.samples.some(sample => sample.tag === 'input'), 'S103_APP_LOGIN_FORM_NOT_MEASURED');

  await browser.login(account);
  await waitFor(() => browser.visible('#inquiry-list'), 'S103_APP_HOME_NOT_READY');
  await injectAppStatusFixtures(browser);
  const appHome = await audit(browser, 'APP_HOME', ['header', '#section-nav', '#legal-warning', '#msg', '#view']);
  const appPhases = await browser.evaluate(`(()=>Array.from(document.querySelectorAll('#s103-contrast-fixtures .craft-draft-status')).map(node=>node.dataset.phase))()`);
  check(appPhases.length === 5 && appHome.samples.some(sample => sample.selector.includes('.craft-draft-status')), 'S103_APP_STATUS_COVERAGE_INVALID');

  await browser.logout('token');
  await browser.go('/studio');
  await waitFor(() => browser.visible('#main input[type=email]'), 'S103_STUDIO_LOGIN_NOT_READY');
  const studioLoginMessage = await browser.evaluate(`(()=>{const message=document.getElementById('message');if(!message)return false;message.classList.add('error');message.dataset.kind='error';message.textContent='S103 synthetischer Studio-Fehlerstatus';return true;})()`);
  check(studioLoginMessage === true, 'S103_STUDIO_LOGIN_FIXTURE_FAILED');
  const studioLogin = await audit(browser, 'STUDIO_LOGIN', ['header', '.legal-nav', '#message', '#main']);
  check(studioLogin.samples.some(sample => sample.tag === 'input'), 'S103_STUDIO_LOGIN_FORM_NOT_MEASURED');

  await browser.login(account);
  await waitFor(() => browser.visible('#control-work-section'), 'S103_STUDIO_ADMIN_RELOGIN_FAILED');
  await injectStudioFixtures(browser);
  const studioAdminRegression = await audit(browser, 'STUDIO_ADMIN_RELOGIN', ['header', '#message', '#main']);
  const probeCreated = await browser.evaluate(`(()=>{const root=document.querySelector('#main');if(!root)return false;const node=document.createElement('p');node.id='s103-low-contrast-probe';node.style.cssText='color:#fff;background:#fff;font-size:16px';node.textContent='Synthetische Kontrastprobe';root.append(node);return true;})()`);
  check(probeCreated === true, 'S103_FAILURE_PROBE_NOT_CREATED');
  let probeFailure = '';
  try { await audit(browser, 'NEGATIVE_PROBE', ['#main']); }
  catch (error) { probeFailure = error?.message ?? ''; }
  await browser.evaluate("document.getElementById('s103-low-contrast-probe')?.remove();true");
  check(probeFailure.includes('S103_CONTRAST_FAILURE_NEGATIVE_PROBE')
      && probeFailure.includes('#s103-low-contrast-probe') && probeFailure.includes('1:1'),
    'S103_FAILURE_OUTPUT_NOT_SELECTOR_SPECIFIC');

  const audits = [studioAdmin, appLogin, appHome, studioLogin, studioAdminRegression];
  const textSamples = audits.reduce((sum, report) => sum + report.samples.length, 0);
  const componentSamples = audits.reduce((sum, report) => sum + report.components.length, 0);
  check(componentSamples >= 8, 'S103_COMPONENT_COVERAGE_TOO_SMALL');
  const skipped = audits
    .flatMap(report => report.skipped.map(item => item.imageBackground))
    .filter((selector, index, all) => all.indexOf(selector) === index);
  console.log(`PASS S103 contrast: ${textSamples} rendered text samples met WCAG AA text thresholds and ${componentSamples} enabled text-control borders met 3:1 across App/Studio login and authenticated pages, including synthetic error, capability, work, and craft statuses. A deliberate 1:1 fixture emitted its exact selector and ratio.${skipped.length ? ` Image-backed text zones explicitly excluded: ${skipped.join(', ')}.` : ''}`);
}
