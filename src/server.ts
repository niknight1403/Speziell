import { checkoutRoutes } from "./routes/checkout.js";
import { wishesRoutes } from "./routes/wishes.js";
import { piecesRoutes } from "./routes/pieces.js";
import { parseStartupConfig } from './config/startup.js';
import Fastify from 'fastify';
import { fileURLToPath } from 'node:url';
import { purgeExpiredRevocations } from './auth/revocations.js';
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
import { sendSafeApiError } from './db/apiError.js';
import { safeLoggerOptions } from './logger.js';
import { applyMutationBodyLimits } from './http/requestLimits.js';

const config = parseStartupConfig(process.env);
const secret = config.authSecret;
const publicUrl = config.publicUrl;
const { db, pool } = createDb(config.databaseUrl);
const getAuthUser = createGetAuthUser(db, secret);
const app = Fastify({logger:safeLoggerOptions(), trustProxy: config.trustedProxy });
applyMutationBodyLimits(app);

app.setErrorHandler((err, request, reply) => {
  return sendSafeApiError(err, reply, request.log);
});

await app.register(webRoutes, { db, getAuthUser, publicDir: fileURLToPath(new URL('../public', import.meta.url)) });
await app.register(coreRoutes, { db, secret });
await app.register(inquiriesWorkflowRoute, { db, getAuthUser });
await app.register(marketplaceRoutes, { db, getAuthUser });
await app.register(piecesRoutes, { db, getAuthUser });
await app.register(wishesRoutes, { db, getAuthUser });
await app.register(studioRoutes, { db, getAuthUser });
await app.register(checkoutRoutes,{db,getAuthUser,publicUrl,enabled:config.testCheckoutEnabled,
  testKey:config.stripeTestSecretKey,testSecret:config.stripeTestWebhookSecret});
await app.register(controlCenterRoutes, { db, getAuthUser });
await app.register(controlWorkRoutes, { db, getAuthUser });
await app.register(controlBusinessRoutes, { db, getAuthUser });
await app.register(craftRoutes, { db, getAuthUser });
await app.register(unikateRoutes, { db, getAuthUser });
await app.register(pilotRoutes, { db, getAuthUser });
await app.register(speziellRoutes, {
  db, getAuthUser, publicUrl,
  mediaUrl: config.mediaUrl,
  intakeUrl: config.intakeUrl,
  webhookSecret: config.stripeWebhookSecret,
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
await app.listen({ port: config.port, host: config.bindHost });
