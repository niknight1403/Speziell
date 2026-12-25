// S24 only inside the verified S21 ephemeral schema. Real HTTP, PG and Chromium.
import {randomUUID} from 'node:crypto';
import {withInternalBrowser,waitFor,check} from './internal-browser.mjs';
export async function testQuoteIntegrity({db,base,accounts,profile,fakeAccount}){
  const one=await fakeAccount('CUSTOMER'),two=await fakeAccount('CUSTOMER');
  const specialist=accounts.find(a=>a.role==='SPECIALIST'),admin=accounts.find(a=>a.role==='ADMIN');
  const niche=(await db.query("SELECT id FROM niches WHERE slug='mikrozement'")).rows[0].id;
  // S22 created a genuine second test business and real owned uploaded reference.
  const second=(await db.query("SELECT sp.id,sp.user_id,u.email FROM specialist_profiles sp JOIN users u ON u.id=sp.user_id WHERE sp.company_name='Fiktiver Zweitbetrieb'")).rows[0];
  const bPassword=randomUUID()+'-S24-fixture';
  // This is the explicitly isolated synthetic account only; use real auth hash.
  const {hashPassword}=await import('../dist/auth/auth.js');
  await db.query('UPDATE users SET password_hash=$2 WHERE id=$1',[second.user_id,await hashPassword(bPassword)]);
  async function raw(method,path,token,body){
    const res=await fetch(base+path,{method,headers:{...(token?{authorization:'Bearer '+token}:{}),...(body?{'content-type':'application/json'}:{})},body:body?JSON.stringify(body):undefined});
    return {status:res.status,json:await res.json()};
  }
  async function call(method,path,token,body,status=200){
    const r=await raw(method,path,token,body);check(r.status===status,'S24_HTTP_'+method+'_'+status+'_GOT_'+r.status);return r.json;
  }
  async function auth(a){return (await call('POST','/auth/login',null,{email:a.email,password:a.password})).token;}
  const [ct,ct2,st,bt,at]=await Promise.all([one,two,specialist,{email:second.email,password:bPassword},admin].map(auth));
  const baseline=(await db.query('SELECT (SELECT count(*)::int FROM credit_ledger) AS credits,(SELECT count(*)::int FROM inquiry_contact_consents) AS grants')).rows[0];
  const detail={tags:['mikrozement'],region:'heinsberg',description:'Rein synthetische S24-Anfrage zur Angebotsprüfung. Keine tatsächlichen Personen oder Aufträge werden gebucht.',contactName:'Test Name',contactEmail:'test@example.invalid',contactPhone:'00000000'};
  const path=id=>'/inquiries/'+id;
  async function create(token,hybrid=false){
    const id=(await call('POST','/inquiries',token,{nicheId:niche},201)).inquiryId;
    await call('POST',path(id)+'/details',token,detail);
    if(hybrid)await db.query("UPDATE inquiries SET billing_mode_used='hybrid_fee' WHERE id=$1",[id]);
    const match=await call('POST',path(id)+'/match',token,{customerLat:51.06,customerLon:6.1,limit:50});
    check(match.matches.some(x=>x.specialist_id===profile)&&match.matches.some(x=>x.specialist_id===second.id),'S24_REQUIRED_MATCHES_MISSING');
    return id;
  }
  const offer=async (id,sid,token)=> (await call('GET',path(id),token)).matches.find(x=>x.specialistId===sid);
  const quote=(id,sid,token,amount)=>call('POST',path(id)+'/transition',token,{targetStatus:'QUOTED',specialistId:sid,quotedAmountEur:amount});
  const accept=(o)=>({targetStatus:'BOOKED',specialistId:o.specialistId,quoteRevision:o.quoteRevision,acceptedAmountEur:o.quotedAmountEur});
  const transition=(id,token,body,status=200)=>call('POST',path(id)+'/transition',token,body,status);
  const openRow=(id)=>"Array.from(document.querySelectorAll('.inquiry-list .row')).find(b=>b.textContent.includes("+JSON.stringify(id.slice(0,8))+"))";
  await db.query("INSERT INTO specialist_subscriptions (specialist_id,plan_code,status) VALUES ($1,'pro_betrieb','ACTIVE') ON CONFLICT (specialist_id) DO UPDATE SET plan_code='pro_betrieb',status='ACTIVE'",[profile]);
  const id=await create(ct,true);
  // Specialist quote through the actual rendered form, not a bypassed token.
  await withInternalBrowser(base,async browser=>{
    const {go,login,evaluate,logout}=browser;await go('/');await login(specialist);
    await waitFor(()=>evaluate("!!("+openRow(id)+")"),'S24_SPECIALIST_INQUIRY_MISSING');
    await evaluate(openRow(id)+'.click()');
    await waitFor(()=>evaluate("!!document.querySelector('input[name=amount]')"),'S24_QUOTE_FORM_MISSING');
    await evaluate("document.querySelector('input[name=amount]').value='1200';document.querySelector('input[name=amount]').form.querySelector('button').click()");
    await waitFor(()=>evaluate("document.querySelector('#view').textContent.includes('1.200,00')"),'S24_QUOTE_UI_NOT_SAVED');
    await logout('token');
  });
  const first=await offer(id,profile,ct);
  check(first.quoteRevision&&first.quotedAmountEur===1200,'S24_FIRST_QUOTE_MISSING');
  await transition(id,ct,{targetStatus:'BOOKED',specialistId:profile},422);
  await transition(id,ct2,accept(first),403);
  await transition(id,at,accept(first),403);
  await transition(id,ct,{...accept(first),acceptedAmountEur:1199.99},409);
  await transition(id,ct,{...accept(first),quoteRevision:randomUUID()},409);
  await transition(id,ct,{...accept(first),acceptedAmountEur:1200.001},400);
  // Browser loads old revision, then quote is reissued with SAME amount.
  await withInternalBrowser(base,async browser=>{
    const {go,login,evaluate,logout}=browser;await go('/');await login(one);
    await waitFor(()=>evaluate("!!("+openRow(id)+")"),'S24_CUSTOMER_INQUIRY_MISSING');
    await evaluate(openRow(id)+'.click()');
    const selector='[data-action=accept-quote][data-specialist-id="'+profile+'"]';
    const target='document.querySelector('+JSON.stringify(selector)+')';
    await waitFor(()=>evaluate("!!"+target),'S24_ACCEPT_BUTTON_MISSING');
    check(await evaluate(target+".textContent.includes('1.200,00')"),'S24_DISPLAY_AMOUNT_MISMATCH');
    await quote(id,profile,st,1200);
    const revised=await offer(id,profile,ct);
    check(revised.quoteRevision!==first.quoteRevision&&revised.quotedAmountEur===first.quotedAmountEur,'S24_SAME_PRICE_REVISION_NOT_CHANGED');
    await evaluate(target+'.click()');
    await waitFor(()=>evaluate("document.getElementById('msg').textContent.includes('Diese Bestätigung wurde nicht übernommen')"),'S24_STALE_UI_NOT_RECOVERED');
    check((await call('GET',path(id),ct)).status==='QUOTED','S24_STALE_BROWSER_BOOKED');
    // Changed price too; stale display is refused and refreshed to visible new amount.
    await quote(id,profile,st,1250.25);
    await evaluate(target+'.click()');
    await waitFor(()=>evaluate(target+"?.textContent.includes('1.250,25')"),'S24_PRICE_REFRESH_FAILED');
    const latest=await offer(id,profile,ct);
    check(latest.quotedAmountEur===1250.25,'S24_LATEST_AMOUNT_MISMATCH');
    await evaluate(target+'.click()');
    await waitFor(()=>evaluate("document.getElementById('view').innerText.includes('Status: Gebucht')"),'S24_CURRENT_OFFER_NOT_BOOKED');
    await logout('token');
  });
  const accepted=await offer(id,profile,ct);
  check(accepted.status==='ACCEPTED'&&accepted.quotedAmountEur===1250.25,'S24_BOUND_ACCEPTANCE_WRONG');
  const state=async i=>(await db.query("SELECT (SELECT count(*)::int FROM inquiry_status_history WHERE inquiry_id=$1) AS history,(SELECT count(*)::int FROM inquiry_matches WHERE inquiry_id=$1 AND status='ACCEPTED') AS accepted,(SELECT sum(platform_fee_eur)::text FROM inquiry_matches WHERE inquiry_id=$1 AND status='ACCEPTED') AS fee",[i])).rows[0];
  const before=await state(id);
  check(before.accepted===1&&Number(before.fee)===62.51,'S24_FEE_WRONG');
  await transition(id,ct,accept(accepted));
  const after=await state(id);
  check(JSON.stringify(before)===JSON.stringify(after),'S24_REPLAY_MUTATED_HISTORY_OR_FEE');
  await transition(id,ct,accept(first),409);
  await call('GET','/leads/'+id+'/contact',st,undefined,403);
  console.log('PASS S24 real rendered quote, stale same-price revision and changed price refresh rejected, exact current browser acceptance, admin/other owner denied, replay no fee/history mutation or implicit contact grant.');
  async function pair(token,hybrid=false){
    const i=await create(token,hybrid);
    await quote(i,profile,st,1000);await quote(i,second.id,bt,1200);
    return {i,a:await offer(i,profile,token),b:await offer(i,second.id,token)};
  }
  const competing=await pair(ct);
  const raced=await Promise.all([competing.a,competing.b].map(o=>raw('POST',path(competing.i)+'/transition',ct,accept(o))));
  check(raced.filter(r=>r.status===200).length===1&&raced.filter(r=>r.status===409).length===1,'S24_COMPETING_BOOKINGS_NOT_EXCLUSIVE');
  check((await state(competing.i)).accepted===1,'S24_MULTIPLE_ACCEPTED');
  const winner=raced[0].status===200?competing.a:competing.b,loser=winner===competing.a?competing.b:competing.a;
  const snapshot=await state(competing.i);
  await transition(competing.i,ct,accept(winner));
  await transition(competing.i,ct,accept(loser),409);
  check(JSON.stringify(snapshot)===JSON.stringify(await state(competing.i)),'S24_COMPETING_REPLAY_MUTATED');
  const declining=await pair(ct);
  const [booked,declined]=await Promise.all([raw('POST',path(declining.i)+'/transition',ct,accept(declining.a)),raw('POST',path(declining.i)+'/matches/'+profile+'/decline',st)]);
  check([booked.status,declined.status].sort().join(',')==='200,409','S24_DECLINE_BOOK_RACE_UNSAFE');
  check((await state(declining.i)).accepted===(booked.status===200?1:0),'S24_DECLINE_ACCEPTED_WRONG');
  const canceling=await pair(ct2);
  const [book,cancel]=await Promise.all([raw('POST',path(canceling.i)+'/transition',ct2,accept(canceling.a)),raw('POST',path(canceling.i)+'/transition',ct2,{targetStatus:'CANCELED',expectedStatus:'QUOTED'})]);
  check([book.status,cancel.status].sort().join(',')==='200,409','S24_CANCEL_BOOK_RACE_UNSAFE');
  check((await state(canceling.i)).accepted===(book.status===200?1:0),'S24_CANCEL_ACCEPTED_WRONG');
  // Historical already-booked row without revision: read and owner cancellation continue.
  const old=(await db.query("INSERT INTO inquiries (customer_id,niche_id,status) VALUES ($1,$2,'BOOKED') RETURNING id",[two.id,niche])).rows[0].id;
  await db.query("INSERT INTO inquiry_matches (inquiry_id,specialist_id,status,quoted_amount_eur,platform_fee_eur) VALUES ($1,$2,'ACCEPTED',432.10,0)",[old,profile]);
  check((await offer(old,profile,ct2)).quoteRevision===null&&(await offer(old,profile,at)).quotedAmountEur===432.1,'S24_LEGACY_READ_FAILED');
  await transition(old,ct2,{targetStatus:'CANCELED',expectedStatus:'BOOKED'});
  check((await offer(old,profile,ct2)).status==='ACCEPTED','S24_LEGACY_HISTORY_LOST');
  const final=(await db.query('SELECT (SELECT count(*)::int FROM credit_ledger) AS credits,(SELECT count(*)::int FROM inquiry_contact_consents) AS grants')).rows[0];
  check(JSON.stringify(baseline)===JSON.stringify(final),'S24_LEDGER_OR_CONTACT_GRANT_MUTATED');
  console.log('PASS S24 real PostgreSQL concurrent accept/decline/cancel, one accepted maximum, idempotent replay, historical legacy booking read/cancel, no contact consent/credit changes.');
}
