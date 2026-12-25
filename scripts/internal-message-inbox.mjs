// S25: >200 real PostgreSQL message rows and actual Chromium inbox/paging/read actions.
import {randomUUID} from 'node:crypto';
import {withInternalBrowser,waitFor,check} from './internal-browser.mjs';
export async function testMessageInbox({db,base,accounts,profile,fakeAccount}){
  const customer=await fakeAccount('CUSTOMER'),stranger=await fakeAccount('CUSTOMER');
  const specialist=accounts.find(a=>a.role==='SPECIALIST'),admin=accounts.find(a=>a.role==='ADMIN');
  async function raw(method,path,token,body){
    const res=await fetch(base+path,{method,headers:{...(token?{authorization:'Bearer '+token}:{}),...(body?{'content-type':'application/json'}:{})},body:body?JSON.stringify(body):undefined});
    return {status:res.status,json:await res.json(),cache:res.headers.get('cache-control')};
  }
  async function call(method,path,token,body,status=200){
    const r=await raw(method,path,token,body);check(r.status===status,'S25_HTTP_'+method+'_'+status+'_GOT_'+r.status);return r.json;
  }
  async function auth(a){return (await call('POST','/auth/login',null,{email:a.email,password:a.password})).token;}
  const [ct,st,ot,at]=await Promise.all([customer,specialist,stranger,admin].map(auth));
  const niche=(await db.query("SELECT id FROM niches WHERE slug='mikrozement'")).rows[0].id;
  const detail={tags:['mikrozement'],region:'heinsberg',description:'Rein synthetische S25-Anfrage zur Nachrichtenprüfung. Keine tatsächlichen Personen oder Aufträge.',contactName:'Test Kontakt Name',contactEmail:'synthetisch@example.invalid',contactPhone:'00000000'};
  const create=async()=>{
    const id=(await call('POST','/inquiries',ct,{nicheId:niche},201)).inquiryId;
    await call('POST','/inquiries/'+id+'/details',ct,detail);
    const match=await call('POST','/inquiries/'+id+'/match',ct,{customerLat:51.06,customerLon:6.1,limit:50});
    check(match.matches.some(x=>x.specialist_id===profile),'S25_MATCH_MISSING');return id;
  };
  const id=await create(),other=await create();
  const thread=(i)=>'/inquiries/'+i+'/matches/'+profile+'/messages';
  const chat=thread(id),otherChat=thread(other);
  const pii=detail.contactName+' '+detail.contactEmail+' '+detail.contactPhone;
  const consent=(granted)=>call('PUT','/inquiries/'+id+'/contact-consent/'+profile,ct,{granted});
  // Legacy historical paid entitlement, no charge or external contact in fixture.
  await db.query('INSERT INTO lead_unlocks (inquiry_id,specialist_id,credits) VALUES ($1,$2,2)',[id,profile]);
  // Old rows include equal timestamp and raw legacy PII. All are synthetic.
  await db.query(`INSERT INTO inquiry_messages (inquiry_id,specialist_id,sender_user_id,body,client_message_id,created_at)
    SELECT $1,$2,CASE WHEN n%2=0 THEN $3::uuid ELSE $4::uuid END,
      CASE WHEN n=1 THEN $5 ELSE 'Synthetische Nachricht '||n END,gen_random_uuid(),'2026-01-01 10:00:00+00'::timestamptz
    FROM generate_series(1,235) n ORDER BY n`,[id,profile,specialist.id,customer.id,pii]);
  const legacyOld=(await db.query('SELECT id FROM inquiry_messages WHERE inquiry_id=$1 ORDER BY message_seq LIMIT 1',[id])).rows[0].id;
  await consent(true);
  const retryId=randomUUID();
  const sent=await call('POST',chat,ct,{body:pii,clientMessageId:retryId});
  check(sent.body===pii,'S25_GRANTED_MESSAGE_NOT_ORIGINAL');
  await consent(false);
  const replay=await call('POST',chat,ct,{body:pii,clientMessageId:retryId});
  check(replay.id===sent.id&&!replay.body.includes(detail.contactEmail)&&!replay.body.includes(detail.contactName),'S25_REVOKED_REPLAY_LEAK');
  const otherMessage=await call('POST',otherChat,ct,{body:'Anderes synthetisches Gespräch',clientMessageId:randomUUID()});
  const first=(await call('GET',chat+'?limit=50',ct));
  check(typeof first.nextCursor==='string'&&first.nextCursor.length>0,'S25_FIRST_CURSOR_MISSING');
  const secondPage=await call('GET',chat+'?limit=50&cursor='+encodeURIComponent(first.nextCursor),ct);
  check(secondPage.messages.length===50&&!secondPage.messages.some(x=>first.messages.some(y=>y.id===x.id)),'S25_API_SECOND_PAGE_DUPLICATE_OR_MISSING');
  const specialistState=await call('GET',chat+'?limit=50',st);
  check(first.unreadCount===117&&specialistState.unreadCount===119,'S25_INITIAL_UNREAD_WRONG');
  check(first.lastReadMessageId===null&&specialistState.lastReadMessageId===null,'S25_GET_IMPLICIT_READ');
  const firstIds=(await db.query('SELECT id FROM inquiry_messages WHERE inquiry_id=$1 AND specialist_id=$2 ORDER BY message_seq',[id,profile])).rows.map(r=>r.id);
  check(firstIds.length===236,'S25_FIXTURE_MESSAGE_COUNT');
  const inbox=await raw('GET','/messages/inbox',ct);
  check(inbox.status===200&&inbox.cache==='private, no-store'&&inbox.json.items.some(x=>x.inquiry_id===id&&x.unreadCount===117),'S25_INBOX_WRONG');
  check(!JSON.stringify(inbox.json).includes(detail.contactEmail)&&inbox.json.items.every(i=>!('body' in i)),'S25_INBOX_RAW_PREVIEW');
  const outsider=await call('GET','/messages/inbox',ot);
  check(outsider.items.length===0,'S25_FOREIGN_INBOX_LEAK');
  await call('GET','/messages/inbox',at,undefined,403);
  await call('GET',chat,ot,undefined,404);
  await call('POST',chat+'/read',ot,{messageId:sent.id},404);
  await call('POST',chat+'/read',at,{messageId:sent.id},403);
  await call('POST',chat+'/read',ct,{messageId:otherMessage.id},404);
  await call('POST',chat+'/read',ct,{messageId:randomUUID()},404);
  await call('GET',otherChat+'?cursor='+encodeURIComponent(first.nextCursor),ct,undefined,400);
  const oldNewest=firstIds.at(-1);
  let newIncoming;
  // Actual browser inbox opens correct thread (not merely endpoint injection),
  // loads older pages while another message arrives, explicit own read.
  await withInternalBrowser(base,async browser=>{
    const {go,login,evaluate,logout,visible}=browser;
    await go('/');await login(customer);
    await waitFor(()=>visible('[data-nav=messages]'),'S25_INBOX_NAV_MISSING');
    await evaluate("document.querySelector('[data-nav=messages]').click()");
    const inboxRow='document.querySelector('+JSON.stringify('[data-thread="'+id+':'+profile+'"]')+')';
    await waitFor(()=>evaluate("!!"+inboxRow),'S25_INBOX_ROW_MISSING');
    check(await evaluate(inboxRow+".textContent.includes('117 ungelesen')"),'S25_UI_UNREAD_MISSING');
    await evaluate(inboxRow+'.click()');
    const card='document.querySelector('+JSON.stringify('section[data-thread="'+profile+'"]')+')';
    await waitFor(()=>evaluate(card+"?.querySelectorAll('.message-item').length===50"),'S25_LATEST_PAGE_MISSING');
    check(await evaluate(card+".querySelector('.message-state').textContent.includes('117 ungelesen')"),'S25_UI_GET_MARKED_READ');
    newIncoming=await call('POST',chat,st,{body:'Neue synthetische Nachricht',clientMessageId:randomUUID()});
    const older=card+".querySelectorAll('button')";
    const clickOlder="Array.from("+older+").find(b=>b.textContent==='Ältere Nachrichten laden').click()";
    for(const count of [100,150,200,236]){
      check(await evaluate("Array.from("+older+").some(b=>b.textContent==='Ältere Nachrichten laden'&&!b.hidden&&!b.disabled)"),'S25_OLDER_BUTTON_NOT_ENABLED_'+count);
      await evaluate(clickOlder);
      try{await waitFor(()=>evaluate(card+".querySelectorAll('.message-item').length==="+count),'S25_OLDER_PAGE_'+count+'_MISSING');}catch{
        const diag=await evaluate("(()=>({count:"+card+".querySelectorAll('.message-item').length,code:(document.getElementById('msg').textContent.includes('Nachrichtenliste')?'BAD_CURSOR':document.getElementById('msg').textContent.includes('INTERNAL_SERVER_ERROR')?'SERVER':document.getElementById('msg').textContent?'OTHER':'EMPTY')}))()");
        throw new Error('S25_OLDER_PAGE_'+count+'_GOT_'+diag.count+'_'+diag.code);
      }
    }
    const ids=await evaluate("Array.from("+card+".querySelectorAll('.message-item')).map(x=>x.dataset.messageId)");
    check(JSON.stringify(ids)===JSON.stringify(firstIds),'S25_PAGING_DUPLICATE_OR_LOSS');
    check(!ids.includes(newIncoming.id),'S25_NEW_MESSAGE_REORDERED_OLD_PAGE');
    check(await evaluate("!"+card+".querySelector('.message-list').textContent.includes("+JSON.stringify(detail.contactEmail)+")"),'S25_PAGED_REVOKED_PII_LEAK');
    const readButton="Array.from("+older+").find(b=>b.textContent==='Bis hier gelesen markieren')";
    await evaluate(readButton+'.click()');
    await waitFor(()=>evaluate(card+".querySelector('.message-state').textContent==='1 ungelesen'"),'S25_READ_MARKED_UNSEEN_MESSAGE');
    let marker=await call('GET',chat+'?limit=1',ct);
    check(marker.lastReadMessageId===oldNewest,'S25_OLD_VISIBLE_BOUNDARY_WRONG');
    await evaluate("Array.from("+older+").find(b=>b.textContent==='Nachrichten laden').click()");
    await waitFor(()=>evaluate("!!"+card+".querySelector("+JSON.stringify('[data-message-id="'+newIncoming.id+'"]')+")"),'S25_REFRESH_NEW_ARRIVAL_MISSING');
    await evaluate(readButton+'.click()');
    await waitFor(()=>evaluate(card+".querySelector('.message-state').textContent==='0 ungelesen'"),'S25_EXPLICIT_READ_FAILED');
    await logout('token');
  });
  const custAfter=await call('GET',chat+'?limit=1',ct),specAfter=await call('GET',chat+'?limit=1',st);
  check(custAfter.unreadCount===0&&custAfter.lastReadMessageId===newIncoming.id&&specAfter.unreadCount===119&&specAfter.lastReadMessageId===null,'S25_PARTICIPANT_MARKERS_NOT_INDEPENDENT');
  console.log('PASS S25 actual Chromium inbox, 236 messages over five chronological pages without duplicate/loss despite concurrent new arrival; explicit read not beyond visible newest, independent unread state, legacy/revoked data masked and cross-user/admin marker denied.');
  // Two real concurrent reads: later boundary wins even when older request repeats.
  await Promise.all([legacyOld,newIncoming.id,oldNewest].map(messageId=>call('POST',chat+'/read',st,{messageId})));
  const marker=await call('GET',chat+'?limit=1',st);
  check(marker.lastReadMessageId===newIncoming.id&&marker.unreadCount===0,'S25_MONOTONIC_READ_RACE_FAILED');
  await call('POST',chat+'/read',st,{messageId:legacyOld});
  check((await call('GET',chat+'?limit=1',st)).lastReadMessageId===newIncoming.id,'S25_MARKER_MOVED_BACK');
  // Send replay with same client ID races, exactly one physical row, different
  // text or another conversation with same client ID must return conflict.
  const key=randomUUID(),body={body:'Einmalige synthetische Nachricht',clientMessageId:key};
  const duplicates=await Promise.all([call('POST',chat,st,body),call('POST',chat,st,body)]);
  check(duplicates[0].id===duplicates[1].id,'S25_IDEMPOTENT_SEND_RACE_FAILED');
  check((await db.query('SELECT count(*)::int AS n FROM inquiry_messages WHERE sender_user_id=$1 AND client_message_id=$2',[specialist.id,key])).rows[0].n===1,'S25_SEND_DUPLICATE_ROW');
  await call('POST',chat,st,{...body,body:'Anderer Text'},409);
  await call('POST',otherChat,st,body,409);
  // Actual second participant inbox, newly received message count independent.
  await call('POST',chat,ct,{body:'Neue allgemeine Antwort',clientMessageId:randomUUID()});
  await withInternalBrowser(base,async browser=>{
    const {go,login,evaluate,logout}=browser;await go('/');await login(specialist);
    await waitFor(()=>evaluate("!!document.querySelector('[data-nav=messages]')"),'S25_SPECIALIST_NAV_MISSING');
    await evaluate("document.querySelector('[data-nav=messages]').click()");
    const row='document.querySelector('+JSON.stringify('[data-thread="'+id+':'+profile+'"]')+')';
    await waitFor(()=>evaluate(row+"?.textContent.includes('1 ungelesen')"),'S25_SPECIALIST_UNREAD_WRONG');
    await evaluate(row+'.click()');
    const card='document.querySelector('+JSON.stringify('section[data-thread="'+profile+'"]')+')';
    await waitFor(()=>evaluate(card+"?.querySelectorAll('.message-item').length===50"),'S25_SPECIALIST_THREAD_MISSING');
    await evaluate("Array.from("+card+".querySelectorAll('button')).find(b=>b.textContent==='Bis hier gelesen markieren').click()");
    await waitFor(()=>evaluate(card+".querySelector('.message-state').textContent==='0 ungelesen'"),'S25_SPECIALIST_READ_MISSING');
    await logout('token');
  });
  check((await call('GET',chat+'?limit=1',ct)).unreadCount===1,'S25_SPECIALIST_READ_CHANGED_CUSTOMER');
  console.log('PASS S25 real PostgreSQL concurrent read marker monotonic, cross-thread duplicate send rejected, identical concurrent clientMessageId exactly one row, both participant browser read controls independent.');
}
