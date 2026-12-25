'use strict';
// A conservative static warning remains visible if status is missing or the server cannot be reached.
(async()=>{
  const warning=document.getElementById('legal-warning');
  if (!warning) return;
  let legalReady=false;
  try {
    const response=await fetch('/legal/status',{cache:'no-store',credentials:'omit'});
    if (!response.ok) return;
    const state=await response.json();
    if (state.imprintConfigured===true && state.privacyConfigured===true) { warning.hidden=true; legalReady=true; }
    else if (state.imprintConfigured===false || state.privacyConfigured===false) warning.textContent='Impressum oder Datenschutzhinweise sind noch nicht vollständig hinterlegt. Bitte registriere dich bis zur Fertigstellung nicht neu und gib keine personenbezogenen Daten ein.';
  } catch { /* leave notice visible */ }
  finally {
    window.speziellLegalReady=legalReady;
    document.dispatchEvent(new Event('speziell-legal-status'));
  }
})();
