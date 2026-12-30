import {randomBytes,randomUUID} from 'node:crypto';
import {hashPassword} from '../dist/auth/auth.js';
import {syntheticFixtureLocation} from './synthetic-fixture.mjs';
import {withInternalBrowser,waitFor} from './internal-browser.mjs';

const check=(condition,code)=>{if(!condition)throw new Error(code);};
const readJson=async response=>({status:response.status,body:await response.json()});

export async function testS117Composition({db,base,customer,inquiryId}){
  const suffix=randomUUID();
  const specialist={id:randomUUID(),email:`s117-owner-${suffix}@example.invalid`,password:randomBytes(24).toString('base64url'),role:'SPECIALIST'};
  const admin={id:randomUUID(),email:`s117-admin-${suffix}@example.invalid`,password:randomBytes(24).toString('base64url'),role:'ADMIN'};
  const ids=[specialist.id,admin.id];
  let specialistProfileId;
  const checkoutId=randomUUID();
  try{
    for(const account of [specialist,admin]){
      await db.query('INSERT INTO users(id,email,password_hash,role) VALUES($1,$2,$3,$4)',
        [account.id,account.email,await hashPassword(account.password),account.role]);
    }
    specialistProfileId=(await db.query(
      'INSERT INTO specialist_profiles(user_id,company_name,postal_code,city,latitude,longitude,service_radius_km) VALUES($1,$2,$3,$4,$5,$6,10) RETURNING id',
      [specialist.id,'S117 Synthetic Owner',syntheticFixtureLocation.postalCode,syntheticFixtureLocation.city,
        syntheticFixtureLocation.latitude,syntheticFixtureLocation.longitude],
    )).rows[0].id;

    const legal=await readJson(await fetch(`${base}/legal/status`));
    check(legal.status===200&&legal.body.imprintConfigured===false&&legal.body.privacyConfigured===false
      &&legal.body.publicSignupAllowed===false,'S117_PUBLIC_LEGAL_GATES_NOT_CLOSED');
    const usersBefore=(await db.query('SELECT count(*)::int AS n FROM users')).rows[0].n;
    const registration=await readJson(await fetch(`${base}/auth/register`,{
      method:'POST',headers:{'content-type':'application/json'},
      body:JSON.stringify({email:`s117-denied-${randomUUID()}@example.invalid`,password:randomBytes(24).toString('base64url'),role:'CUSTOMER'}),
    }));
    const usersAfter=(await db.query('SELECT count(*)::int AS n FROM users')).rows[0].n;
    check(registration.status===503&&registration.body.error==='LEGAL_NOTICES_REQUIRED'&&usersAfter===usersBefore,
      'S117_PUBLIC_REGISTRATION_GATE_OPEN');
    const publicShowcase=await fetch(`${base}/specialists/${specialistProfileId}/showcase`);
    check(publicShowcase.status===404,'S117_PUBLIC_SHOWCASE_GATE_OPEN');

    const login=await readJson(await fetch(`${base}/auth/login`,{
      method:'POST',headers:{'content-type':'application/json'},
      body:JSON.stringify({email:specialist.email,password:specialist.password}),
    }));
    check(login.status===200&&typeof login.body.token==='string','S117_OWNER_LOGIN_FAILED');
    const auth={authorization:`Bearer ${login.body.token}`};
    const billing=await readJson(await fetch(`${base}/studio/billing`,{headers:auth}));
    check(billing.status===200&&billing.body.packs&&Object.keys(billing.body.packs).length===0
      &&Array.isArray(billing.body.tests)&&billing.body.tests.length===0,'S117_PAYMENT_CATALOG_OPEN');
    const checkoutCountBefore=(await db.query('SELECT count(*)::int AS n FROM test_checkouts')).rows[0].n;
    const creditCountBefore=(await db.query('SELECT count(*)::int AS n FROM credit_ledger WHERE specialist_id=$1',[specialistProfileId])).rows[0].n;
    const checkout=await readJson(await fetch(`${base}/studio/test-checkout`,{
      method:'POST',headers:{...auth,'content-type':'application/json'},
      body:JSON.stringify({id:checkoutId,credits:10}),
    }));
    const webhook=await readJson(await fetch(`${base}/webhooks/stripe-test`,{
      method:'POST',headers:{'content-type':'application/json'},body:'{}',
    }));
    const checkoutCountAfter=(await db.query('SELECT count(*)::int AS n FROM test_checkouts')).rows[0].n;
    const creditCountAfter=(await db.query('SELECT count(*)::int AS n FROM credit_ledger WHERE specialist_id=$1',[specialistProfileId])).rows[0].n;
    check(checkout.status===404&&checkout.body.error==='NOT_FOUND'&&webhook.status===404
      &&webhook.body.error==='NOT_FOUND'&&checkoutCountAfter===checkoutCountBefore&&creditCountAfter===creditCountBefore,
      'S117_PAYMENT_GATE_OPEN');

    const activeConsents=(await db.query(
      'SELECT count(*)::int AS n FROM inquiry_contact_consents WHERE inquiry_id=$1 AND revoked_at IS NULL',[inquiryId],
    )).rows[0].n;
    const contact=await readJson(await fetch(`${base}/leads/${inquiryId}/contact`,{headers:auth}));
    check(activeConsents===0&&contact.status===403&&contact.body.error==='LOCKED','S117_CONTACT_GATE_OPEN');

    for(const account of [customer,specialist,admin]){
      await withInternalBrowser(base,async browser=>{
        await browser.go('/');
        await browser.login(account);
        check(await browser.role()===account.role,`S117_${account.role}_APP_ROLE_MISMATCH`);
        check(await browser.evaluate('window.speziellPublicSignupAllowed===false'),'S117_BROWSER_PUBLIC_SIGNUP_GATE_OPEN');
        if(account.role==='CUSTOMER')
          await waitFor(()=>browser.visible('.inquiry-list'),'S117_CUSTOMER_E2E_VIEW_MISSING');
        if(account.role==='SPECIALIST'||account.role==='ADMIN'){
          await browser.go('/studio');
          await browser.login(account);
          check(await browser.role()===account.role,`S117_${account.role}_STUDIO_ROLE_MISMATCH`);
          if(account.role==='SPECIALIST'){
            await waitFor(()=>browser.visible('#main'),'S117_OWNER_STUDIO_VIEW_MISSING');
            const adminRoute=await browser.evaluate(
              "(async()=>{const r=await fetch('/studio/admin',{headers:{authorization:'Bearer '+sessionStorage.getItem('studio-token')}});return r.status})()",
            );
            check(adminRoute===403,'S117_OWNER_ADMIN_GATE_OPEN');
          }else{
            await waitFor(()=>browser.visible('#control-center'),'S117_ADMIN_STUDIO_VIEW_MISSING');
            await waitFor(()=>browser.evaluate(
              "Array.from(document.querySelectorAll('button')).some(b=>b.textContent.trim()==='Pilot öffnen')",
            ),'S117_ADMIN_PILOT_NAV_MISSING');
            await browser.evaluate("Array.from(document.querySelectorAll('button')).find(b=>b.textContent.trim()==='Pilot öffnen').click();true");
            await waitFor(()=>browser.visible('.pilot-grid'),'S117_ADMIN_PILOT_VIEW_MISSING');
            const pilot=await browser.evaluate("document.getElementById('main')?.innerText||''");
            check(pilot.includes('Vorbereitung')&&pilot.includes('Gesperrt'),'S117_ADMIN_PILOT_NOT_LOCKED');
            check(!(await browser.evaluate(
              "Array.from(document.querySelectorAll('button')).some(b=>b.textContent.trim()==='Rechtliche Prüfung bestätigen')",
            )),'S117_ADMIN_ATTESTATION_GATE_OPEN');
          }
        }
      });
    }
    console.log('PASS S117 isolated PostgreSQL/Loopback/Chromium composition: CUSTOMER, SPECIALIST owner and ADMIN roles; public, legal, payment, contact and pilot gates closed.');
  }finally{
    await db.query('DELETE FROM test_checkouts WHERE id=$1 AND specialist_id=$2',[checkoutId,specialistProfileId]).catch(()=>{});
    if(specialistProfileId)await db.query('DELETE FROM specialist_profiles WHERE id=$1',[specialistProfileId]).catch(()=>{});
    await db.query('DELETE FROM users WHERE id=ANY($1::uuid[])',[ids]).catch(()=>{});
  }
}
