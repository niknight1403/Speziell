import {describe,it,expect} from 'vitest';
import {cursorPage,discovery} from '../src/craft/discovery.js';
import {cursorTime,isUtcMicrosecondTimestamp} from '../src/db/cursor.js';
import {safeRegion,safeMerchantLabel} from '../src/craft/profiles.js';
const time='2027-01-01T10:00:00.123456Z',id='11111111-1111-4111-8111-111111111111';
describe('craft discovery cursor',()=>{
  it('uses one canonical UTC timestamp with exactly six validated fractional digits',()=>{
    expect(cursorTime('i.updated_at')).toBe(`to_char(i.updated_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`);
    expect(isUtcMicrosecondTimestamp('2027-01-01T10:00:00.123001Z')).toBe(true);
    expect(isUtcMicrosecondTimestamp('2027-01-01T10:00:00.123999Z')).toBe(true);
    for(const value of ['2027-01-01 10:00:00.123456+01','2027-01-01T10:00:00.123Z','2027-02-31T10:00:00.123456Z','2027-01-01T10:00:60.123456Z'])expect(isUtcMicrosecondTimestamp(value)).toBe(false);
    expect(()=>cursorTime('i.updated_at; DROP TABLE users')).toThrow('CURSOR_COLUMN_INVALID');
  });
  it('uses exact microseconds and binds normalized terms/category/kind, without exposing cursor internals in rows',()=>{
    const request=discovery('feed',{q:'Glas   LICHT',category:'wasser-glas',limit:1},'cards');
    const result=cursorPage([{id,cursor_at:time,title:'Synthetic'},{id:'22222222-2222-4222-8222-222222222222',cursor_at:time}],request);
    expect(result.items).toEqual([{id,title:'Synthetic'}]);expect(result.nextCursor).toBeTruthy();
    const token=result.nextCursor!;
    const restored=discovery('feed',{q:'licht glas',category:'wasser-glas',cursor:token},'cards');
    expect(restored.time).toBe(time);expect(restored.id).toBe(id);
    for(const input of [{q:'other',category:'wasser-glas'}, {q:'licht glas',category:'led-licht'}] as const)expect(()=>discovery('feed',{...input,cursor:token},'cards')).toThrow('CRAFT_CURSOR_INVALID');
    expect(()=>discovery('feed',{q:'licht glas',category:'wasser-glas',cursor:token},'collections')).toThrow('CRAFT_CURSOR_INVALID');
  });
  it('binds specialist filters and masks contact or location-like region values',()=>{
    const request=discovery('feed',{specialist:id,limit:1},'cards');
    const token=cursorPage([{id,cursor_at:time},{id:'22222222-2222-4222-8222-222222222222',cursor_at:time}],request).nextCursor!;
    expect(discovery('feed',{specialist:id,cursor:token},'cards').id).toBe(id);
    expect(()=>discovery('feed',{cursor:token},'cards')).toThrow('CRAFT_CURSOR_INVALID');
    expect(safeRegion('Mönchengladbach')).toBe('Mönchengladbach');
    expect(safeRegion('Straße 12, 52525')).toBe('Region nicht angegeben');
    expect(safeMerchantLabel('Werkstatt test@example.invalid')).toContain('[Kontakt verborgen]');
  });
  it('rejects invalid format, impossible date and nonfeed pagination',()=>{
    const key=discovery('feed',{},'cards').filter;
    const valid=Buffer.from(JSON.stringify([1,time,id,key])).toString('base64url');
    const wrongFilter=Buffer.from(JSON.stringify([1,time,id,'0'.repeat(24)])).toString('base64url');
    const invalid=[
      '', 'bad', valid+'=',
      Buffer.from(JSON.stringify([1,'2027-02-31T10:00:00.123456Z',id,key])).toString('base64url'),
      Buffer.from(JSON.stringify([1,time,'not-an-id',key])).toString('base64url'),
      Buffer.from(JSON.stringify([1,time,id,wrongFilter])).toString('base64url'),
      wrongFilter,
    ];
    expect(()=>discovery('feed',{cursor:valid},'cards')).not.toThrow();
    for(const cursor of invalid)expect(()=>discovery('feed',{cursor},'cards')).toThrow('CRAFT_CURSOR_INVALID');
    expect(()=>discovery('own',{q:'x'},'cards')).toThrow('VALIDATION_FAILED');
    expect(()=>discovery('feed',{q:'a b c d e f g'},'cards')).toThrow('VALIDATION_FAILED');
    expect(()=>discovery('feed',{limit:25},'cards')).toThrow('VALIDATION_FAILED');
  });
});
