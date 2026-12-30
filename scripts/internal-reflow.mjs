// S104: real Chromium text reflow checks in a loopback-only internal fixture.
import { check } from './internal-browser.mjs';

export async function testReflowLayout(browser, label) {
  for (const [width, height] of [[320, 844], [390, 844], [844, 390]]) {
    for (const enlarged of [false, true]) {
      await browser.reflow(width, height, enlarged);
      const scale = enlarged ? '200' : '100';
      const issues = await browser.evaluate("(()=>{const root=document.documentElement;const controls=Array.from(document.querySelectorAll('button,a[href],input,select,textarea,summary')).filter(e=>e.getClientRects().length&&getComputedStyle(e).visibility!=='hidden'&&!e.classList.contains('skip-link'));const mark=e=>e.tagName.toLowerCase()+(e.id?'#'+e.id:'')+(e.classList.length?'.'+Array.from(e.classList).slice(0,2).join('.'):''),inside=e=>{const r=e.getBoundingClientRect();return r.left>=-2&&r.right<=root.clientWidth+2;},clippedByAncestor=e=>{const r=e.getBoundingClientRect();for(let p=e.parentElement;p&&p!==root;p=p.parentElement){if(['hidden','clip'].includes(getComputedStyle(p).overflowX)){const a=p.getBoundingClientRect();if(r.left<a.left-2||r.right>a.right+2)return true;}}return false;},forms=Array.from(document.querySelectorAll('form')).filter(e=>e.getClientRects().length).filter(e=>!inside(e)||clippedByAncestor(e)).map(mark).slice(0,5),clipped=controls.filter(e=>!inside(e)||clippedByAncestor(e)).map(mark).slice(0,5),actions=controls.filter(e=>e.matches('button,a[href],input[type=button],input[type=submit],summary')).filter(e=>!inside(e)||clippedByAncestor(e)||e.matches('button,summary,input[type=button],input[type=submit]')&&(e.scrollWidth>e.clientWidth+2||e.scrollHeight>e.clientHeight+2)).map(mark).slice(0,5);return {overflow:root.scrollWidth>root.clientWidth+1,forms,clipped,actions,unlabelled:controls.filter(e=>e.matches('input:not([type=hidden]),select,textarea')&&!e.labels?.length&&!e.getAttribute('aria-label')&&!e.getAttribute('aria-labelledby')).length}})()");
      check(!issues.overflow, 'S104_' + label + '_DOCUMENT_OVERFLOW_' + width + '_' + scale);
      check(!issues.forms.length, 'S104_' + label + '_FORM_CLIPPED_' + width + '_' + scale + '_' + issues.forms.join('_'));
      check(!issues.clipped.length, 'S104_' + label + '_CONTROL_CLIPPED_' + width + '_' + scale + '_' + issues.clipped.join('_'));
      check(!issues.actions.length, 'S104_' + label + '_ACTION_CLIPPED_' + width + '_' + scale + '_' + issues.actions.join('_'));
      check(issues.unlabelled === 0, 'S104_' + label + '_MISSING_LABEL_' + width + '_' + scale);
    }
  }
  await browser.reflow(390, 844);
}
