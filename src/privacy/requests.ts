import type { DbExecutor } from '../billing/entitlementService.js';

type Reader = Pick<DbExecutor,'query'>;
export class PrivacyRequestError extends Error {
  constructor(public readonly code: string) { super(code); }
}
export const isAccountId = (id: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);
export function cutoffDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new PrivacyRequestError('INVALID_CUTOFF');
  const date=new Date(value+'T00:00:00Z');
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0,10)!==value || date.getTime()>Date.now()) throw new PrivacyRequestError('INVALID_CUTOFF');
  return date;
}
const REFERENCES = {
  wishes:'SELECT 1 FROM wishes WHERE customer=$1',
  specialistProfiles: 'SELECT 1 FROM specialist_profiles WHERE user_id=$1',
  customerInquiries: 'SELECT 1 FROM inquiries WHERE customer_id=$1',
  sentMessages: 'SELECT 1 FROM inquiry_messages WHERE sender_user_id=$1',
  favorites:'SELECT 1 FROM piece_favorites WHERE account=$1',
  pieceRequests: 'SELECT 1 FROM piece_requests WHERE buyer=$1',
  ownedMedia: 'SELECT 1 FROM media_files WHERE owner_user_id=$1',
  craftFavorites: 'SELECT 1 FROM craft_favorites WHERE user_id=$1',
  controlFollowups:'SELECT 1 FROM control_followups WHERE owner_user_id=$1',
  controlServiceRuns:'SELECT 1 FROM control_service_runs WHERE owner_user_id=$1',
  controlWorkItems:'SELECT 1 FROM control_work_items WHERE owner_user_id=$1',
  controlWorkEvents:'SELECT 1 FROM control_work_events WHERE owner_user_id=$1',
  unikateAudit:'SELECT 1 FROM unikate_audit_events WHERE owner_user_id=$1',
  unikateReports:'SELECT 1 FROM unikate_reports WHERE reporter_user_id=$1',
  unikateSellerProfiles:'SELECT 1 FROM unikate_seller_profiles WHERE owner_user_id=$1',
  unikateFavorites:'SELECT 1 FROM unikate_favorites WHERE user_id=$1',
  unikateBuyerInquiries:'SELECT 1 FROM unikate_inquiries WHERE buyer_user_id=$1',
  unikateSellerInquiries:'SELECT 1 FROM unikate_inquiries WHERE seller_user_id=$1',
  unikateDrafts: 'SELECT 1 FROM unikate_listings WHERE owner_user_id=$1',
  unikateCreateReceipts: 'SELECT 1 FROM unikate_create_receipts WHERE owner_user_id=$1',
  pilotAudit: 'SELECT 1 FROM pilot_audit WHERE actor_id=$1',
  pilotInquiryLinks: 'SELECT 1 FROM pilot_inquiries WHERE operator_id=$1',
  pilotAttestations: 'SELECT 1 FROM speziell_pilot WHERE legal_verified_by=$1',
} as const;
type Reference = keyof typeof REFERENCES;
const KNOWN_USER_FKS = new Set([
  'wishes.customer','piece_favorites.account','piece_requests.buyer',
  'specialist_profiles.user_id','inquiries.customer_id','media_files.owner_user_id',
  'craft_favorites.user_id','unikate_listings.owner_user_id','unikate_audit_events.owner_user_id',
  'control_work_items.owner_user_id','control_followups.owner_user_id',
  'unikate_reports.reporter_user_id','unikate_create_receipts.owner_user_id',
  'unikate_seller_profiles.owner_user_id','unikate_favorites.user_id',
  'unikate_inquiries.buyer_user_id','unikate_inquiries.seller_user_id',
  'pilot_audit.actor_id','pilot_inquiries.operator_id','speziell_pilot.legal_verified_by',
]);
async function unknownUserReferences(db:Reader) {
  const {rows}=await db.query<{table: string; column: string; local: boolean; single: boolean}>(
    "SELECT r.relname AS \"table\",a.attname AS \"column\",n.nspname=current_schema() AS \"local\",cardinality(c.conkey)=1 AS \"single\" FROM pg_constraint c JOIN pg_class r ON r.oid=c.conrelid JOIN pg_namespace n ON n.oid=r.relnamespace JOIN pg_attribute a ON a.attrelid=r.oid AND a.attnum=ANY(c.conkey) WHERE c.contype='f' AND c.confrelid='users'::regclass");
  return rows.filter(x=>!x.local||!x.single||!KNOWN_USER_FKS.has(x.table+'.'+x.column)).length;
}
export async function accountInventory(db: Reader, userId:string, lock=false) {
  if (!isAccountId(userId)) throw new PrivacyRequestError('INVALID_ACCOUNT_ID');
  const {rows}=await db.query<{role:string}>('SELECT role FROM users WHERE id=$1'+(lock?' FOR UPDATE':''),[userId]);
  if (!rows[0]) throw new PrivacyRequestError('ACCOUNT_NOT_FOUND');
  const refs=Object.entries(REFERENCES).map(([k,sql])=>'('+ 'SELECT count(*)::int FROM ('+sql+') AS refs'+') AS "'+k+'"').join(', ');
  const referenceCounts=(await db.query<Record<Reference,number>>('SELECT '+refs,[userId])).rows[0];
  const blockers=Object.entries(referenceCounts).filter(([,n])=>n>0).map(([k])=>k);
  if (rows[0].role==='ADMIN') blockers.push('adminRole');
  const unknownForeignKeys=await unknownUserReferences(db);
  if (unknownForeignKeys) blockers.push('schemaReviewRequired');
  return {accountId:userId,role:rows[0].role,references:referenceCounts,unknownForeignKeys,blockers,eligibleForUnusedAccountRowErasure:blockers.length===0};
}
const PARTICIPANT = 'i.customer_id=$1 OR EXISTS (SELECT 1 FROM inquiry_matches im2 JOIN specialist_profiles sp2 ON sp2.id=im2.specialist_id WHERE im2.inquiry_id=i.id AND sp2.user_id=$1)';
const EXPORT_LIMIT = 10_000;
// Fixed, parameterized columns. No password hashes, bearer tokens, raw payment
// events, media payloads, other parties' message bodies or contact data from unrelated requests.
const SECTIONS: Record<string,string> = {
  account:'SELECT id,email,role,created_at FROM users WHERE id=$1',
  specialistProfile:'SELECT id,company_name,postal_code,city,latitude,longitude,service_radius_km,verified_master,response_hours_avg FROM specialist_profiles WHERE user_id=$1',
  specialties:'SELECT sn.id,n.slug,sn.is_enabled,sn.method_summary_de,sn.custom_price_eur FROM specialist_niches sn JOIN specialist_profiles sp ON sp.id=sn.specialist_id JOIN niches n ON n.id=sn.niche_id WHERE sp.user_id=$1',
  favorites:'SELECT piece FROM piece_favorites WHERE account=$1',
  submittedReviews:'SELECT r.inquiry_id,r.rating FROM niche_reviews r JOIN inquiries i ON i.id=r.inquiry_id WHERE i.customer_id=$1',
  wishes:'SELECT id,title,description,region,budget,status,created_at,expires_at FROM wishes WHERE customer=$1',
  wishResponses:'SELECT r.wish,r.message,r.email FROM wish_responses r JOIN specialist_profiles s ON s.id=r.maker WHERE s.user_id=$1',
  ownPieces:'SELECT p.id,p.title,p.details,p.category,p.cents,p.visibility,p.created_at FROM pieces p JOIN specialist_profiles s ON s.id=p.maker WHERE s.user_id=$1',
  ownPieceRequests:'SELECT piece,message,email FROM piece_requests WHERE buyer=$1',
  portfolio:'SELECT pi.id,pi.specialist_niche_id,pi.title,pi.image_key FROM portfolio_items pi JOIN specialist_niches sn ON sn.id=pi.specialist_niche_id JOIN specialist_profiles sp ON sp.id=sn.specialist_id WHERE sp.user_id=$1',
  reviews:'SELECT nr.id,nr.niche_id,nr.rating FROM niche_reviews nr JOIN specialist_profiles sp ON sp.id=nr.specialist_id WHERE sp.user_id=$1',
  tags:'SELECT st.tag FROM specialist_tags st JOIN specialist_profiles sp ON sp.id=st.specialist_id WHERE sp.user_id=$1',
  travel:'SELECT t.free_km,t.eur_per_km FROM specialist_travel t JOIN specialist_profiles sp ON sp.id=t.specialist_id WHERE sp.user_id=$1',
  proofs:'SELECT p.id,p.kind,p.title,p.file_key,p.verified_at FROM specialist_proofs p JOIN specialist_profiles sp ON sp.id=p.specialist_id WHERE sp.user_id=$1',
  subscriptions:'SELECT ss.plan_code,ss.status FROM specialist_subscriptions ss JOIN specialist_profiles sp ON sp.id=ss.specialist_id WHERE sp.user_id=$1',
  ownInquiryCraftOrigins:'SELECT inquiry_id,original_card_id,source_revision,source_category,source_intent,created_at,revoked_at FROM inquiry_craft_origins WHERE customer_id=$1',
  ownInquiries:'SELECT i.id,n.slug,i.status,i.billing_mode_used,i.created_at,i.updated_at FROM inquiries i JOIN niches n ON n.id=i.niche_id WHERE i.customer_id=$1',
  ownMessageReadMarkers:'SELECT r.inquiry_id,r.specialist_id,r.reader_role,r.updated_at,m.id AS last_read_message_id FROM inquiry_message_read_markers r JOIN inquiries i ON i.id=r.inquiry_id JOIN specialist_profiles sp ON sp.id=r.specialist_id JOIN inquiry_messages m ON m.message_seq=r.last_read_seq WHERE (r.reader_role=\'CUSTOMER\' AND i.customer_id=$1) OR (r.reader_role=\'SPECIALIST\' AND sp.user_id=$1)',
  contactConsentRecords:'SELECT c.inquiry_id,c.specialist_id,c.granted_at,c.revoked_at FROM inquiry_contact_consents c JOIN inquiries i ON i.id=c.inquiry_id JOIN specialist_profiles sp ON sp.id=c.specialist_id WHERE i.customer_id=$1 OR sp.user_id=$1',
  ownInquiryDetails:'SELECT d.inquiry_id,d.tags,d.region,d.description,d.contact_name,d.contact_email,d.contact_phone,d.qualified_at,d.created_at FROM inquiry_details d JOIN inquiries i ON i.id=d.inquiry_id WHERE i.customer_id=$1',
  involvedOfferRecords:'SELECT im.id,im.inquiry_id,im.status,im.quoted_amount_eur,im.quote_revision,CASE WHEN sp.user_id=$1 THEN im.platform_fee_eur ELSE NULL END AS own_platform_fee_eur FROM inquiry_matches im JOIN specialist_profiles sp ON sp.id=im.specialist_id JOIN inquiries i ON i.id=im.inquiry_id WHERE i.customer_id=$1 OR sp.user_id=$1',
  involvedInquiryStatusHistory:'SELECT h.inquiry_id,h.from_status,h.to_status,h.changed_at FROM inquiry_status_history h JOIN inquiries i ON i.id=h.inquiry_id WHERE '+PARTICIPANT,
  ownSentMessages:'SELECT id,inquiry_id,body,created_at FROM inquiry_messages WHERE sender_user_id=$1',
  involvedIncomingMessageMetadata:'SELECT m.id,m.inquiry_id,m.created_at FROM inquiry_messages m JOIN inquiries i ON i.id=m.inquiry_id JOIN specialist_profiles sp ON sp.id=m.specialist_id WHERE m.sender_user_id<>$1 AND (i.customer_id=$1 OR sp.user_id=$1)',
  ownMediaMetadata:'SELECT key,mime,octet_length(data) AS bytes,created_at FROM media_files WHERE owner_user_id=$1',
  relatedControlFollowupMetadata:'SELECT f.inquiry_id,f.source_status,f.state,f.revision,f.created_at,f.updated_at FROM control_followups f JOIN inquiries i ON i.id=f.inquiry_id WHERE i.customer_id=$1',
  ownControlFollowups:'SELECT id,inquiry_id,source_status,state,revision,created_at,updated_at FROM control_followups WHERE owner_user_id=$1',
  ownControlWork:'SELECT id,capability,CASE WHEN source_id IS NULL THEN brief ELSE NULL END AS own_brief,source_kind,source_id,source_revision,source_review_revision,state,revision,result_kind,created_at,updated_at FROM control_work_items WHERE owner_user_id=$1',
  ownControlServiceRuns:'SELECT work_id,work_revision,outcome,reason,created_at FROM control_service_runs WHERE owner_user_id=$1',
  ownControlWorkEvents:'SELECT work_id,revision,event,actor_role,created_at FROM control_work_events WHERE owner_user_id=$1',
  ownUnikateAudit:'SELECT listing_id,revision,event,actor_role,reason,created_at FROM unikate_audit_events WHERE owner_user_id=$1',
  ownUnikateReports:'SELECT id,original_listing_id,listing_revision,reason,status,created_at,resolved_at FROM unikate_reports WHERE reporter_user_id=$1',
  ownUnikateSellerProfile:'SELECT id,display_label,region,updated_at FROM unikate_seller_profiles WHERE owner_user_id=$1',
  ownUnikateFavorites:'SELECT listing_id,saved_at FROM unikate_favorites WHERE user_id=$1',
  ownUnikateInquiries:'SELECT id,original_listing_id,listing_revision,reference_price_cents,message,state,created_at,withdrawn_at,contact_name,contact_email,contact_phone,contact_granted_at,contact_revoked_at FROM unikate_inquiries WHERE buyer_user_id=$1',
  involvedUnikateInquiryMetadata:'SELECT id,original_listing_id,listing_revision,reference_price_cents,state,created_at,withdrawn_at,contact_granted_at,contact_revoked_at FROM unikate_inquiries WHERE seller_user_id=$1',
  ownUnikateDrafts:'SELECT id,category,title,description,materials,width_mm,height_mm,depth_mm,price_cents,piece_kind,quantity_total,quantity_available,pickup,shipping,state,revision,rights_confirmed_at,submitted_at,reviewed_at,review_reason,rights_withdrawn_at,seller_kind,safety_confirmed_at,safety_revision,created_at,updated_at FROM unikate_listings WHERE owner_user_id=$1',
  ownUnikateMedia:'SELECT id,listing_id,mime,octet_length(data) AS bytes,created_at FROM unikate_media WHERE owner_user_id=$1',
  ownUnikateCreateReceipts:'SELECT request_id,listing_id,created_at FROM unikate_create_receipts WHERE owner_user_id=$1',
  ownCraftModeration:'SELECT e.entity_type,e.entity_id,e.revision,e.event,e.actor_role,e.reason,e.status,e.created_at FROM craft_moderation_events e JOIN specialist_profiles sp ON sp.id=e.specialist_id WHERE sp.user_id=$1',
  ownCraftFavorites:'SELECT card_id,saved_at FROM craft_favorites WHERE user_id=$1',
  ownCraftCollections:'SELECT g.id,g.title,g.description,g.expected_count,g.status,g.revision,g.rights_confirmed_at,g.rights_withdrawn_at,g.submitted_at,g.reviewed_at,ARRAY(SELECT i.card_id FROM craft_collection_items i WHERE i.collection_id=g.id ORDER BY i.position) AS card_ids FROM craft_collections g JOIN specialist_profiles sp ON sp.id=g.specialist_id WHERE sp.user_id=$1',
  ownCraftCards:'SELECT c.id,c.category,c.title,c.description,c.materials,c.technique,c.applications,c.revision,c.moderation_revision,c.rights_withdrawn_at,c.mime,octet_length(c.data) AS bytes,c.status,c.rights_confirmed_at,c.submitted_at,c.reviewed_at FROM craft_cards c JOIN specialist_profiles sp ON sp.id=c.specialist_id WHERE sp.user_id=$1',
  ownShowcaseProjects:'SELECT p.id,p.inquiry_id,p.tag,p.region,p.title,p.room_type,p.budget_min_eur,p.budget_max_eur,p.duration_days,p.before_key,p.after_key,p.consent_at,p.created_at FROM showcase_projects p JOIN specialist_profiles sp ON sp.id=p.specialist_id WHERE sp.user_id=$1',
  customerProjectConsent:'SELECT p.id,p.inquiry_id,p.title,p.consent_at,p.created_at FROM showcase_projects p JOIN inquiries i ON i.id=p.inquiry_id WHERE i.customer_id=$1',
  testCheckouts:'SELECT t.id,t.credits,t.cents,t.created_at,t.paid_at FROM test_checkouts t JOIN specialist_profiles s ON s.id=t.specialist_id WHERE s.user_id=$1',
  ownCredits:'SELECT l.id::text,l.delta,l.reason,l.ref_key,l.created_at FROM credit_ledger l JOIN specialist_profiles sp ON sp.id=l.specialist_id WHERE sp.user_id=$1',
  ownLeadUnlocks:'SELECT l.inquiry_id,l.credits,l.unlocked_at,l.refunded_at FROM lead_unlocks l JOIN specialist_profiles sp ON sp.id=l.specialist_id WHERE sp.user_id=$1',
  ownPaymentEventMetadata:"SELECT e.event_id,e.type,e.received_at FROM billing_events e JOIN credit_ledger l ON l.ref_key='purchase:'||e.event_id AND l.reason='PURCHASE' JOIN specialist_profiles sp ON sp.id=l.specialist_id WHERE sp.user_id=$1",
  ownProjectBoosts:'SELECT b.month,b.tag,b.project_id FROM project_boosts b JOIN showcase_projects p ON p.id=b.project_id JOIN specialist_profiles sp ON sp.id=p.specialist_id WHERE sp.user_id=$1',
  ownLinkedPilotCandidate:'SELECT c.id,c.name,c.city,c.niche,c.source_url,c.evidence,c.status,c.consent_at,c.approved_at,c.feedback_at,c.activated_at,c.created_at,c.updated_at FROM pilot_candidates c JOIN specialist_profiles sp ON sp.id=c.profile_id WHERE sp.user_id=$1',
  ownPilotOperatorMetadata:'SELECT id::text,event,candidate_id,created_at FROM pilot_audit WHERE actor_id=$1',
  ownPilotInquiryLinkMetadata:'SELECT inquiry_id,linked_at FROM pilot_inquiries WHERE operator_id=$1',
  ownPilotAttestationMetadata:'SELECT legal_verified_at,last_tick_at FROM speziell_pilot WHERE legal_verified_by=$1',
};
async function collectReviewExportSnapshot(db:Reader,userId:string) {
  const inventory=await accountInventory(db,userId);
  const records: Record<string,unknown[]>={};
  for (const [section,sql] of Object.entries(SECTIONS)) {
    const {rows}=await db.query(sql+' LIMIT '+(EXPORT_LIMIT+1),[userId]);
    if (rows.length>EXPORT_LIMIT) throw new PrivacyRequestError('EXPORT_MANUAL_BATCH_REQUIRED');
    records[section]=rows;
  }
  return {
    format:'speziell-private-review-export-v1', accountId:userId, generatedAt:new Date().toISOString(),
    reviewRequired:true,
    scope:'Interner Entwurf – keine abschließende Auskunft. Vor Weitergabe Identität, Drittpersonen, freie Texte, Bild-/PDF-Inhalte, gesetzliche Ausnahmen und Vollständigkeit prüfen.',
    omitted:['Passwort-Hash, Tokens und technische Geheimnisse','Nachrichteninhalte anderer Sender (manuelle Relevanz-/Drittrechte-Prüfung erforderlich)',
      'Dateiinhalte (nur eigene Metadaten: gezielte sichere Kopien nach Prüfung)','Hosting-/Proxy-/Support-Logs, Sicherungen und externe Empfänger',
      'Öffentlich recherchierte Pilotdaten ohne eindeutige Kontoverknüpfung, weitere Fälle zur manuellen Prüfung'],
    inventory,records,
  };
}
/** Pool-backed exports use one read-only repeatable-read snapshot for inventory and every section. */
export async function collectReviewExport(db:Reader & Partial<Pick<DbExecutor,'transaction'>>,userId:string) {
  if (!db.transaction) return collectReviewExportSnapshot(db,userId);
  return db.transaction(async tx=>{
    await tx.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
    return collectReviewExportSnapshot(tx,userId);
  });
}
/** Caller uses SERIALIZABLE transaction. Deliberately erases only a bare account row. */
export async function eraseUnusedAccount(db:Reader,userId:string) {
  const inventory=await accountInventory(db,userId,true);
  if (!inventory.eligibleForUnusedAccountRowErasure) throw new PrivacyRequestError('ERASURE_MANUAL_REVIEW_REQUIRED');
  const conditions=Object.values(REFERENCES).map(sql=>'NOT EXISTS ('+sql+')').join(' AND ');
  const deleted=await db.query("DELETE FROM users WHERE id=$1 AND role<>'ADMIN' AND "+conditions+" RETURNING id",[userId]);
  if (deleted.rowCount!==1) throw new PrivacyRequestError('ERASURE_CONCURRENT_CHANGE');
  return {accountId:userId,accountRowDeleted:true,completeErasure:false,remainingReview:'Logs, Sicherungen, externe Daten und gesetzliche Pflichten gesondert prüfen.'};
}
export async function retentionInventory(db:Reader, cutoff:Date) {
  const q=(await db.query<Record<string,number>>(
    "SELECT "+
    "(SELECT count(*)::int FROM users WHERE created_at<$1) AS \"oldAccountCreations\", "+
    "(SELECT count(*)::int FROM inquiries WHERE updated_at<$1 AND status IN ('COMPLETED','CANCELED')) AS \"oldClosedInquiries\", "+
    "(SELECT count(*)::int FROM wishes WHERE created_at<$1) AS \"oldWishes\", "+
    "(SELECT count(*)::int FROM inquiry_messages WHERE created_at<$1) AS \"oldMessages\", "+
    "(SELECT count(*)::int FROM inquiry_status_history WHERE changed_at<$1) AS \"oldStatusHistory\", "+
    "(SELECT count(*)::int FROM media_files WHERE created_at<$1) AS \"oldMedia\", "+
    "(SELECT count(*)::int FROM control_followups WHERE updated_at<$1) AS \"oldControlFollowups\", "+
    "(SELECT count(*)::int FROM control_work_items WHERE updated_at<$1) AS \"oldControlWork\", "+
    "(SELECT count(*)::int FROM control_service_runs WHERE created_at<$1) AS \"oldControlServiceRuns\", "+
    "(SELECT count(*)::int FROM control_work_events WHERE created_at<$1) AS \"oldControlWorkEvents\", "+
    "(SELECT count(*)::int FROM unikate_audit_events WHERE created_at<$1) AS \"oldUnikateAudit\", "+
    "(SELECT count(*)::int FROM unikate_reports WHERE created_at<$1) AS \"oldUnikateReports\", "+
    "(SELECT count(*)::int FROM unikate_seller_profiles WHERE updated_at<$1) AS \"oldUnikateSellerProfiles\", "+
    "(SELECT count(*)::int FROM unikate_favorites WHERE saved_at<$1) AS \"oldUnikateFavorites\", "+
    "(SELECT count(*)::int FROM unikate_inquiries WHERE created_at<$1) AS \"oldUnikateInquiries\", "+
    "(SELECT count(*)::int FROM unikate_listings WHERE updated_at<$1) AS \"oldUnikateDrafts\", "+
    "(SELECT count(*)::int FROM unikate_media WHERE created_at<$1) AS \"oldUnikateMedia\", "+
    "(SELECT count(*)::int FROM unikate_create_receipts WHERE created_at<$1) AS \"oldUnikateCreateReceipts\", "+
    "(SELECT count(*)::int FROM craft_cards WHERE submitted_at<$1) AS \"oldCraftCards\", "+
    "(SELECT count(*)::int FROM craft_collections WHERE submitted_at<$1) AS \"oldCraftCollections\", "+
    "(SELECT count(*)::int FROM craft_moderation_events WHERE created_at<$1) AS \"oldCraftModeration\", "+
    "(SELECT count(*)::int FROM craft_favorites WHERE saved_at<$1) AS \"oldCraftFavorites\", "+
    "(SELECT count(*)::int FROM inquiry_craft_origins WHERE created_at<$1) AS \"oldCraftInquiryOrigins\", "+
    "(SELECT count(*)::int FROM media_files f WHERE f.created_at<$1 AND NOT EXISTS (SELECT 1 FROM portfolio_items p WHERE p.image_key=f.key) AND NOT EXISTS (SELECT 1 FROM showcase_projects p WHERE f.key IN(p.before_key,p.after_key)) AND NOT EXISTS (SELECT 1 FROM specialist_proofs p WHERE p.file_key=f.key)) AS \"oldUnreferencedMedia\", "+
    "(SELECT count(*)::int FROM credit_ledger WHERE created_at<$1) AS \"oldCreditRecords\", "+
    "(SELECT count(*)::int FROM billing_events WHERE received_at<$1) AS \"oldBillingEvents\", "+
    "(SELECT count(*)::int FROM pilot_candidates WHERE created_at<$1) AS \"oldPilotCandidates\", "+
    "(SELECT count(*)::int FROM pilot_inquiries WHERE linked_at<$1) AS \"oldPilotInquiryLinks\", "+
    "(SELECT count(*)::int FROM pilot_audit WHERE created_at<$1) AS \"oldPilotAudit\"",
    [cutoff])).rows[0];
  return {cutoff:cutoff.toISOString(),readOnly:true,counts:q,
    note:'Nur Bestandszahlen vor frei gewähltem Stichtag; keine Aufbewahrungs-/Löschfrist, kein Nachweis inaktiver Konten, keine Löschung. Logs, Backups, Dritte und gesetzliche Pflichten zusätzlich prüfen.'};
}
