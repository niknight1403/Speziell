import type { FastifyInstance } from 'fastify';
import { join } from 'node:path';
import { readLegalConfig, legalStatus, publicSignupAllowed, type LegalEnv } from '../legal/config.js';
import { imprintPage, privacyPage } from '../legal/pages.js';
import { staticFile } from './staticFile.js';

const HEADERS = {
  'content-security-policy': "default-src 'none'; style-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'cache-control': 'no-store',
};
export function legalRoutes(app:FastifyInstance,publicDir:string,env:LegalEnv) {
  const config=readLegalConfig(env);
  const status=legalStatus(config);
  const signupAllowed=publicSignupAllowed(config,env);
  for (const [url,render,configured] of [
    ['/impressum',imprintPage,status.imprintConfigured],
    ['/datenschutz',privacyPage,status.privacyConfigured],
  ] as const) {
    app.get(url,async(_req,reply)=>{
      reply.headers(HEADERS);
      if (!configured) reply.header('x-robots-tag','noindex, nofollow');
      // Keep the readable incomplete notice visible in native WebView too (HTTP error hides page).
      return reply.type('text/html; charset=utf-8').send(render(config));
    });
  }
  app.get('/legal/status',async(_req,reply)=>reply.headers({'cache-control':'no-store','x-content-type-options':'nosniff'}).send({...status,publicSignupAllowed:signupAllowed}));
  staticFile(app,'/legal.css',join(publicDir,'legal.css'),'text/css; charset=utf-8',{'referrer-policy':'no-referrer'});
  staticFile(app,'/legal-status.js',join(publicDir,'legal-status.js'),'text/javascript; charset=utf-8',{'referrer-policy':'no-referrer'});
}
