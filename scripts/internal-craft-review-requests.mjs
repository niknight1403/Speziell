// Existing sprint fixtures deliberately select current review snapshots (not
// replacement assertions). S39 tests send explicit captured stale tokens.
export async function reviewSnapshot(db,path,body){
  const edit=/^\/craft\/cards\/([0-9a-f-]{36})$/.exec(path);
  if(edit&&typeof body?.revision==='number'){
    const row=(await db.query('SELECT moderation_revision FROM craft_cards WHERE id=$1',[edit[1]])).rows[0];
    return {...body,moderationRevision:row?.moderation_revision??1};
  }
  const m=/^\/craft\/(cards|collections)\/([0-9a-f-]{36})\/review$/.exec(path);
  if(!m||typeof body?.approved!=='boolean')return body;
  const reason=body.approved?'reviewed':'rights_unverified';
  if(m[1]==='cards'){
    if(body.revision===undefined)return body; // preserve missing-revision denial
    const row=(await db.query('SELECT moderation_revision FROM craft_cards WHERE id=$1',[m[2]])).rows[0];
    return {...body,reason,moderationRevision:row?.moderation_revision??1};
  }
  const row=(await db.query('SELECT revision FROM craft_collections WHERE id=$1',[m[2]])).rows[0];
  return {...body,reason,revision:row?.revision??1};
}
