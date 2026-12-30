import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';

const source=readFileSync(new URL('../public/locale-format.js',import.meta.url),'utf8');
const mainHtml=readFileSync(new URL('../public/index.html',import.meta.url),'utf8');
const studioHtml=readFileSync(new URL('../public/studio/index.html',import.meta.url),'utf8');

type LocaleFormat={
  locale:()=>string;
  formatDate:(value:unknown,options?:{timeZone?:string})=>string;
  formatDateTime:(value:unknown,options?:{timeZone?:string})=>string;
  formatCurrency:(value:unknown,currency?:string)=>string;
  formatCurrencyCents:(value:unknown,currency?:string)=>string;
  formatNumber:(value:unknown,options?:Intl.NumberFormatOptions)=>string;
};
function loadLocale(language='de'){
  const context={document:{documentElement:{lang:language}}};
  runInNewContext(source,context);
  return {format:(context as typeof context&{SpeziellLocale:LocaleFormat}).SpeziellLocale,document:context.document};
}

describe('S111 UI-Formate aus der vorhandenen Locale',()=>{
  it('formatiert Eurobeträge und Zahlen nach der bestehenden deutschen HTML-Locale',()=>{
    const {format}=loadLocale();
    expect(format.locale()).toBe('de');
    expect(format.formatCurrency(1234.5)).toBe('1.234,50\u00a0€');
    expect(format.formatCurrencyCents('123450')).toBe('1.234,50\u00a0€');
    expect(format.formatCurrencyCents('-50')).toBe('-0,50\u00a0€');
    expect(format.formatNumber(12.34,{minimumFractionDigits:2})).toBe('12,34');
  });

  it('renders timestamp dates in explicit UTC while retaining an explicit Berlin business-date override',()=>{
    const {format}=loadLocale();
    const timestamp='2026-12-30T23:30:00.000Z';
    expect(format.formatDate(timestamp)).toBe('30.12.2026');
    expect(format.formatDateTime(timestamp)).toBe('30.12.2026, 23:30:00');
    expect(format.formatDate(timestamp,{timeZone:'Europe/Berlin'})).toBe('31.12.2026');
  });

  it('uses exact cents without rounding large totals and follows a changed document language',()=>{
    const {format,document}=loadLocale();
    expect(format.formatCurrencyCents('900719925474099301')).toBe('9.007.199.254.740.993,01\u00a0€');
    document.documentElement.lang='en-GB';
    expect(format.locale()).toBe('en-GB');
    expect(format.formatDate('2026-12-30T23:30:00Z')).toBe('30/12/2026');
    expect(format.formatCurrency(1234.5)).toBe('€1,234.50');
  });

  it('loads the shared formatter before the main, Unikate, and studio scripts that use it',()=>{
    for(const [html,appScript] of [[mainHtml,'/app.js'],[studioHtml,'/studio/app.js']] as const){
      const localeIndex=html.indexOf('/locale-format.js');
      expect(html).toContain('<html lang="de"');
      expect(localeIndex).toBeGreaterThanOrEqual(0);
      expect(localeIndex).toBeLessThan(html.indexOf('/unikate.js'));
      expect(localeIndex).toBeLessThan(html.indexOf(appScript));
    }
  });

  it('returns an empty display value for invalid timestamps and amounts',()=>{
    const {format}=loadLocale();
    expect(format.formatDate('not-a-date')).toBe('');
    expect(format.formatDateTime('not-a-date')).toBe('');
    expect(format.formatCurrency(Number.NaN)).toBe('');
    expect(format.formatCurrencyCents('not-cents')).toBe('');
  });
});
