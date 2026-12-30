'use strict';
(() => {
  const FALLBACK_LOCALE='de-DE';

  function locale(){
    const language=globalThis.document?.documentElement?.lang?.trim();
    if(!language)return FALLBACK_LOCALE;
    try{return Intl.getCanonicalLocales(language)[0]??FALLBACK_LOCALE;}catch{return FALLBACK_LOCALE;}
  }

  function instant(value){
    const date=value instanceof Date?value:new Date(value);
    return Number.isFinite(date.getTime())?date:null;
  }

  function formatDate(value,{timeZone='UTC'}={}){
    const date=instant(value);
    if(!date)return '';
    return new Intl.DateTimeFormat(locale(),{day:'2-digit',month:'2-digit',year:'numeric',timeZone}).format(date);
  }

  function formatDateTime(value,{timeZone='UTC'}={}){
    const date=instant(value);
    if(!date)return '';
    return new Intl.DateTimeFormat(locale(),{day:'2-digit',month:'2-digit',year:'numeric',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23',timeZone}).format(date);
  }

  function formatCurrency(value,currency='EUR'){
    const amount=Number(value);
    if(!Number.isFinite(amount))return '';
    return new Intl.NumberFormat(locale(),{style:'currency',currency}).format(amount);
  }

  function formatCurrencyCents(value,currency='EUR'){
    let cents;
    try{cents=BigInt(value);}catch{return '';}
    const negative=cents<0n,absolute=negative?-cents:cents,whole=absolute/100n;
    const fraction=String(absolute%100n).padStart(2,'0');
    const formatter=new Intl.NumberFormat(locale(),{style:'currency',currency,minimumFractionDigits:2,maximumFractionDigits:2});
    const parts=formatter.formatToParts(negative?(whole===0n?-1n:-whole):whole);
    return parts.map(part=>{
      if(negative&&whole===0n&&part.type==='integer')return '0';
      if(part.type==='fraction')return fraction;
      return part.value;
    }).join('');
  }

  function formatNumber(value,options={}){
    const number=Number(value);
    if(!Number.isFinite(number))return '';
    return new Intl.NumberFormat(locale(),options).format(number);
  }

  globalThis.SpeziellLocale=Object.freeze({locale,formatDate,formatDateTime,formatCurrency,formatCurrencyCents,formatNumber});
})();
