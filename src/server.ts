import { checkoutRoutes } from "./routes/checkout.js";
import { wishesRoutes } from "./routes/wishes.js";
import { piecesRoutes } from "./routes/pieces.js";
import Fastify from 'fastify';
import { fileURLToPath } from 'node:url';
import { purgeExpiredRevocations } from './auth/revocations.js';
import { trustedProxyCidrs } from './routes/trustedProxy.js';
import { createDb } from './db/pool.js';
import { coreRoutes, createGetAuthUser } from './routes/core.js';
import { inquiriesWorkflowRoute } from './routes/inquiriesWorkflow.js';
import { marketplaceRoutes } from './routes/marketplace.js';
import { speziellRoutes } from './routes/speziell.js';
import { pilotRoutes } from './routes/pilot.js';
import { craftRoutes } from './routes/craft.js';
import { unikateRoutes } from './routes/unikate.js';
import { studioRoutes } from './routes/studio.js';
import { controlCenterRoutes } from './routes/controlCenter.js';
import { controlBusinessRoutes } from './routes/controlBusiness.js';
import { controlWorkRoutes } from './routes/controlWork.js';
import { webRoutes } from './routes/web.js';

function required(name: string, minLength = 1): string {
  const value = process.env[name];
  if (!value || value.length < minLength) throw new Error(`Umgebungsvariable ${name} fehlt oder ist zu kurz.`);
  return value;
}

const secret = required('AUTH_SECRET', 32);
const domain = process.env.RAILWAY_PUBLIC_DOMAIN;
const publicUrl = process.env.PUBLIC_URL || (domain ? `https://${domain}` : 'http://localhost:3000');
const { db, pool } = createDb(required('DATABASE_URL'));
const getAuthUser = createGetAuthUser(db, secret);
const app = Fastify({logger:{redact:{paths:['req.headers.authorization','req.headers.cookie','res.headers["set-cookie"]','req.body.password','req.body.token'],censor:'[redacted]'}}, trustProxy: trustedProxyCidrs(process.env.TRUST_PROXY_CIDRS) });

app.setErrorHandler((err, request, reply) => {
  const status = (err as { statusCode?: number }).statusCode;
  if (status && status >= 400 && status < 500) return reply.code(status).send({ error: 'BAD_REQUEST' });
  request.log.error({ err }, 'Unerwarteter Fehler');
  return reply.code(500).send({ error: 'INTERNAL_SERVER_ERROR' });
});

await app.register(webRoutes, { db, getAuthUser, publicDir: fileURLToPath(new URL('../public', import.meta.url)) });
await app.register(coreRoutes, { db, secret });
await app.register(inquiriesWorkflowRoute, { db, getAuthUser });
await app.register(marketplaceRoutes, { db, getAuthUser });
await app.register(piecesRoutes, { db, getAuthUser });
await app.register(wishesRoutes, { db, getAuthUser });
await app.register(studioRoutes, { db, getAuthUser });
await app.register(checkoutRoutes,{db,getAuthUser,publicUrl,enabled:process.env.SPEZIELL_TEST_CHECKOUT==="true"&&process.env.NODE_ENV!=="production",
  testKey:process.env.STRIPE_TEST_SECRET_KEY,testSecret:process.env.STRIPE_TEST_WEBHOOK_SECRET});
await app.register(controlCenterRoutes, { db, getAuthUser });
await app.register(controlWorkRoutes, { db, getAuthUser });
await app.register(controlBusinessRoutes, { db, getAuthUser });
await app.register(craftRoutes, { db, getAuthUser });
await app.register(unikateRoutes, { db, getAuthUser });
await app.register(pilotRoutes, { db, getAuthUser });
await app.register(speziellRoutes, {
  db, getAuthUser, publicUrl,
  mediaUrl: process.env.MEDIA_URL ?? `${publicUrl}/media`,
  intakeUrl: process.env.INTAKE_URL ?? `${publicUrl}/anfrage`,
  webhookSecret: process.env.STRIPE_WEBHOOK_SECRET ?? '',
});
// Opportunistic cleanup only during actual host uptime; no paid or external scheduler.
let cleaning=false;
const cleanup=async()=>{
  if(cleaning)return;cleaning=true;
  try{await purgeExpiredRevocations(db);}catch{app.log.error('Sitzungsbereinigung fehlgeschlagen');}
  finally{cleaning=false;}
};
app.addHook('onReady',cleanup);
const cleanupTimer=setInterval(()=>void cleanup(),3600000);cleanupTimer.unref();
app.addHook('onClose',async()=>clearInterval(cleanupTimer));
// Beim Deployment laufende Anfragen zu Ende führen, dann die Verbindungen schließen.
for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.once(signal, () => {
    void app.close().then(() => pool.end()).then(() => process.exit(0), () => process.exit(1));
  });
}

// Production keeps its existing bind address. Isolated internal fixtures explicitly
// bind literal loopback; never expose their synthetic accounts to a network.
const bindHost=process.env.BIND_HOST ?? '0.0.0.0';
if (!['0.0.0.0','127.0.0.1'].includes(bindHost)) throw new Error('Ungültige BIND_HOST-Konfiguration.');
await app.listen({ port: Number(process.env.PORT ?? 3000), host: bindHost });
