import {assertDedicatedEmptyDb,schemaIdentifier} from './internal-fixture-guard.mjs';

async function removeOwnedSchema({admin,target,marker}){
  const schema=schemaIdentifier(target.schema);
  const identity=(await admin.query('SELECT current_database() AS database,current_user AS role')).rows[0];
  if(identity?.database!==target.database||identity?.role!==target.role)throw new Error('CLEANUP_IDENTITY_MISMATCH');
  const markerRows=(await admin.query('SELECT run_id::text FROM '+schema+'.internal_fixture_run')).rows;
  if(markerRows.length!==1||markerRows[0].run_id!==marker)throw new Error('CLEANUP_MARKER_MISMATCH');
  await admin.query('DROP SCHEMA '+schema+' CASCADE');
  await assertDedicatedEmptyDb(admin,target);
}

export async function cleanupOwnedFixture({stopServer,db,admin,target,marker,created}){
  let ok=true,serverStopped=true,schemaRemoved=false;
  try{await stopServer?.();}catch{ok=false;serverStopped=false;}
  try{if(db)await db.end();}catch{ok=false;}
  if(created){
    if(!admin||!target||!marker||!serverStopped||!ok)ok=false;
    else{
      try{await removeOwnedSchema({admin,target,marker});schemaRemoved=true;}
      catch{ok=false;}
    }
  }
  if(admin){try{await admin.end();}catch{ok=false;}}
  return {ok,schemaRemoved};
}
