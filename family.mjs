import {plannerRoute} from './planner.mjs';
const headers={'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'};
const reply=(data,status=200)=>Response.json(data,{status,headers});
const fail=(message,status=400)=>reply({message},status);
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const feePerEvent=349;
const cutoff=Date.parse('2027-01-01T00:00:00+05:30');
const divisions=['BOYS','GIRLS'];
const ages=[9,11,13,15,17];
const categories=divisions.flatMap(division=>ages.map(age=>division+' SINGLES U'+age));
const encoder=new TextEncoder();
const query=(env,sql,...values)=>env.DB.prepare(sql).bind(...values);
const all=async (env,sql,...values)=>(await query(env,sql,...values).all()).results;
const digest=async (secret,value)=>{
  const key=await crypto.subtle.importKey('raw',encoder.encode(secret),{name:'HMAC',hash:'SHA-256'},false,['sign']);
  return [...new Uint8Array(await crypto.subtle.sign('HMAC',key,encoder.encode(value)))].map(x=>x.toString(16).padStart(2,'0')).join('');
};
function equal(a,b){
  if(a.length!==b.length)return false;
  let mismatch=0;
  for(let i=0;i<a.length;i++)mismatch|=a.charCodeAt(i)^b.charCodeAt(i);
  return mismatch===0;
}
const organizerEmail=env=>env.ADMIN_EMAIL||'thshuttleclub247@gmail.com';
const organizerPassword=env=>env.ADMIN_PASSWORD||env.REVIEW_KEY;
async function authorized(request,env){
  const password=organizerPassword(env);
  const token=request.headers.get('Cookie')?.match(/(?:^|; )shuttle_demo=([^;]+)/)?.[1];
  const [expiry,signature]=token?.split('.')??[];
  return password && /^\d+$/.test(expiry??'') && /^[0-9a-f]{64}$/.test(signature??'') &&
    Number(expiry)>Date.now() && equal(signature,await digest(password,expiry));
}
const cookie=value=>'shuttle_demo='+value+'; Path=/; HttpOnly; Secure; SameSite=Strict';
async function login(request,env){
  const secret=organizerPassword(env);
  if(!secret)return fail('Organizer login has not been configured.',503);
  const bucket=Math.floor(Date.now()/300000);
  const attempt=await query(env,`INSERT INTO family_login_attempts(bucket,attempts) VALUES(?,1)
    ON CONFLICT(bucket) DO UPDATE SET attempts=attempts+1 RETURNING attempts`,bucket).first();
  if(attempt.attempts>24)return fail('Too many attempts. Try again in a few minutes.',429);
  const {email,password}=await request.json();
  if(typeof email!=='string'||typeof password!=='string'||password.length>256||
    email.trim().toLowerCase()!==organizerEmail(env).toLowerCase() ||
    !equal(await digest(secret,password),await digest(secret,secret)))return fail('Incorrect email or password.',401);
  await query(env,'DELETE FROM family_login_attempts WHERE bucket<=?',bucket).run();
  const expiry=String(Date.now()+8*3600000);
  return Response.json({ok:true},{headers:{...headers,'Set-Cookie':cookie(expiry+'.'+await digest(secret,expiry))+'; Max-Age=28800'}});
}
const validText=(x,max=120)=>typeof x==='string'&&x.trim().length>0&&x.length<=max;
const event=(env,id,kind,category=null)=>query(env,'INSERT OR IGNORE INTO family_events(id,family_id,kind,category) VALUES(?,?,?,?)',id+':'+kind+':'+(category??''),id,kind,category);
const uploadTypes={jpg:'image/jpeg',png:'image/png',pdf:'application/pdf'};
async function fileInfo(file){
  if(!(file instanceof File)||!file.size)return null;
  if(file.size>5*1024*1024)throw Error('Each attachment must be 5 MB or less.');
  const bytes=new Uint8Array(await file.arrayBuffer());
  const ext=bytes[0]===255&&bytes[1]===216&&bytes[2]===255?'jpg':
    [137,80,78,71,13,10,26,10].every((n,i)=>bytes[i]===n)?'png':
    [37,80,68,70,45].every((n,i)=>bytes[i]===n)?'pdf':null;
  if(!ext)throw Error('Choose a JPG, PNG or PDF attachment.');
  return {bytes,ext};
}
async function familySubmit(request,env){
  if(Date.now()>=cutoff)return fail('Registration has closed.',409);
  if(Number(request.headers.get('Content-Length'))>27*1024*1024)return fail('Attachments are too large.',413);
  const form=await request.formData();
  let data;
  try{data=JSON.parse(form.get('details'));}catch{return fail('Invalid registration details.');}
  const {id,guardian,email,phone,players,consent}=data??{};
  if(!uuid.test(id??'') || !validText(guardian)||!validText(email,254)||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)||
    !/^(?:\+?91)?[6-9]\d{9}$/.test(phone??'') || consent!==true ||
    !Array.isArray(players)||players.length<1||players.length>5)return fail('Enter valid guardian details and add one to five players.');
  const existing=await query(env,'SELECT id FROM families WHERE id=?',id).first();
  if(existing)return reply({id});
  const items=[];
  const unique=new Set();
  const today=new Date().toISOString().slice(0,10);
  for(const [index,player] of players.entries()){
    const {name,dob,gender,selected}=player??{};
    const identity=String(name).trim().toLowerCase()+'|'+dob;
    const div=gender==='male'?'BOYS':gender==='female'?'GIRLS':null;
    const date=new Date(dob);
    if(!validText(name)||unique.has(identity)||!div||!/^\d{4}-\d{2}-\d{2}$/.test(dob??'')||
      !Number.isFinite(+date)||date.toISOString().slice(0,10)!==dob||dob>today||
      !Array.isArray(selected)||!selected.length||new Set(selected).size!==selected.length||
      selected.some(category=>!categories.includes(category)||!category.startsWith(div+' ')||dob<=(2027-Number(category.split('U').at(-1)))+'-01-10')){
      return fail('Check each player’s date of birth, gender and eligible categories.');
    }
    unique.add(identity);
    let proof;
    try{proof=await fileInfo(form.get('age'+index));}catch(error){return fail(error.message);}
    items.push({id:crypto.randomUUID(),name:name.trim(),dob,gender,selected,proof});
  }
  const total=items.reduce((sum,item)=>sum+item.selected.length*feePerEvent,0);
  for(const player of items)if(player.proof)await env.BUCKET.put('family-age/'+player.id,player.proof.bytes,{customMetadata:{ext:player.proof.ext}});
  try{
    await env.DB.batch([
      query(env,'INSERT INTO families(id,guardian,email,phone,total) VALUES(?,?,?,?,?)',id,guardian.trim(),email.trim(),phone,total),
      ...items.flatMap(player=>[
        query(env,'INSERT INTO family_players(id,family_id,name,dob,gender) VALUES(?,?,?,?,?)',player.id,id,player.name,player.dob,player.gender),
        ...player.selected.map(category=>query(env,'INSERT INTO family_entries(player_id,category,fee) VALUES(?,?,?)',player.id,category,feePerEvent))
      ]),event(env,id,'registration_summary')
    ]);
  }catch(error){if(!await query(env,'SELECT id FROM families WHERE id=?',id).first())throw error;}
  return reply({id,total},201);
}
async function familyData(env,id){
  const family=await query(env,'SELECT * FROM families WHERE id=?',id).first();
  if(!family)return null;
  const players=await all(env,'SELECT * FROM family_players WHERE family_id=? ORDER BY rowid',id);
  const entries=await all(env,`SELECT e.* FROM family_entries e JOIN family_players p ON p.id=e.player_id
    WHERE p.family_id=? ORDER BY e.category`,id);
  return {family,players:players.map(player=>({...player,entries:entries.filter(entry=>entry.player_id===player.id)}))};
}
async function parent(request,env,action){
  const input=action==='claim'?await request.formData():await request.json();
  const id=action==='claim'?input.get('id'):input.id;
  if(!uuid.test(id??''))return fail('Private registration link is invalid.',404);
  const data=await familyData(env,id);
  if(!data)return fail('Registration unavailable.',404);
  if(action==='status')return reply(data);
  if(data.family.paid_at)return fail('Payment has already been approved.',409);
  if(action==='open'){
    await query(env,'UPDATE families SET opened_at=COALESCE(opened_at,CURRENT_TIMESTAMP) WHERE id=?',id).run();
    return reply({ok:true});
  }
  if(input.get('confirmedTerms')!=='on')return fail('Acknowledge the confirmed-entry no-refund policy.');
  const utr=String(input.get('utr')??'').trim().toUpperCase(), method=input.get('method');
  if(!['upi_app','upi_qr'].includes(method)||!/^([A-Z0-9]{6,30})$/.test(utr))return fail('Choose a UPI method and enter the transaction reference.');
  if(data.family.claimed_utr)return fail('Payment proof is already submitted. Contact the organizer for a correction.',409);
  let doc;
  try{doc=await fileInfo(input.get('proof'));}catch(error){return fail(error.message);}
  if(method==='upi_qr'&&!doc)return fail('Attach your QR payment screenshot.');
  const statements=[
    query(env,'UPDATE families SET method=?, claimed_utr=?, confirmed_terms_at=CURRENT_TIMESTAMP WHERE id=? AND paid_at IS NULL AND claimed_utr IS NULL',method,utr,id),
    event(env,id,'organizer_payment_review')
  ];
  if(doc)await env.BUCKET.put('family-payment/'+id,doc.bytes,{onlyIf:{etagDoesNotMatch:'*'},customMetadata:{ext:doc.ext}});
  const [result]=await env.DB.batch(statements);
  return result.meta.changes?reply({message:'Payment submitted for organizer verification.'}):fail('Payment proof was already submitted.',409);
}
async function approve(request,env){
  const {id,reviewed,amount}=await request.json();
  if(!uuid.test(id??'')||reviewed!==true)return fail('Confirm that the bank credit has been checked.');
  const data=await familyData(env,id);
  if(!data?.family.claimed_utr)return fail('No UPI payment is pending.',409);
  if(data.family.paid_at)return reply({message:'Already approved.'});
  if(amount!==data.family.total)return fail('The amount received must match the family total.',409);
  const timestamp=new Date().toISOString();
  try{
    const [result]=await env.DB.batch([
      query(env,'UPDATE families SET approved_utr=claimed_utr,paid_at=? WHERE id=? AND paid_at IS NULL',timestamp,id),
      ...data.players.flatMap(player=>player.entries.map(entry=>query(env,`UPDATE family_entries SET state=CASE WHEN (
        (SELECT COUNT(*) FROM family_entries c WHERE c.category=? AND c.state='confirmed')+
        (SELECT COUNT(*) FROM category_entries old WHERE old.category=? AND old.state='confirmed')+
        (SELECT COUNT(*) FROM registrations old WHERE old.category=? AND old.status='verified' AND old.total_paise IS NULL)
      )<16 AND NOT EXISTS(SELECT 1 FROM tournament_draws d
        WHERE d.category=family_entries.category AND json_extract(d.plan,'$.locked')=1)
        THEN 'confirmed' ELSE 'waitlisted' END
      WHERE player_id=? AND category=? AND state='pending'
      AND EXISTS(SELECT 1 FROM families WHERE id=? AND paid_at=?)`,entry.category,entry.category,entry.category,player.id,entry.category,id,timestamp))),
      event(env,id,'family_receipt'),
      query(env,`INSERT OR IGNORE INTO family_events(id,family_id,kind)
        SELECT ? || ':calendar',?,'calendar_invite' WHERE EXISTS(SELECT 1 FROM family_entries e
        JOIN family_players p ON p.id=e.player_id WHERE p.family_id=? AND e.state='confirmed')`,id,id,id),
      query(env,`INSERT OR IGNORE INTO family_events(id,family_id,kind,category)
        SELECT 'full:'||e.category,?,'organizer_category_full',e.category FROM family_entries e
        JOIN family_players p ON p.id=e.player_id WHERE p.family_id=? AND e.state='confirmed'
        AND (SELECT COUNT(*) FROM family_entries c WHERE c.category=e.category AND c.state='confirmed')>=16`,id,id)
    ]);
    return reply({message:result.meta.changes?'Payment approved.':'Already approved.'});
  }catch(error){if(String(error.message).includes('UNIQUE'))return fail('This UTR is already approved for another family.',409);throw error;}
}
async function overview(env){
  const [families,players,entries,events,legacy]=await Promise.all([
    all(env,'SELECT * FROM families ORDER BY created_at DESC'),
    all(env,'SELECT * FROM family_players ORDER BY rowid'),
    all(env,'SELECT * FROM family_entries ORDER BY category'),
    all(env,'SELECT * FROM family_events ORDER BY rowid DESC LIMIT 150'),
    all(env,`SELECT category,COUNT(*) AS count FROM (SELECT category FROM category_entries WHERE state='confirmed'
      UNION ALL SELECT category FROM registrations WHERE status='verified' AND total_paise IS NULL) GROUP BY category`)
  ]);
  return reply({families,players,entries,events,legacy,categories,
    organizerPhone:'+918668478580',deliveryConfigured:!!env.NOTIFICATION_KEY});
}
export async function familyRoutes(request,env,path){
  if(path==='/api/family/register'&&request.method==='POST')return familySubmit(request,env);
  if(['/api/family/status','/api/family/open','/api/family/claim'].includes(path)&&request.method==='POST')return parent(request,env,path.split('/').at(-1));
  if(path==='/api/organizer/login'&&request.method==='POST')return login(request,env);
  if(path==='/api/family/notification-feed'&&request.method==='GET'){
    if(!env.NOTIFICATION_KEY || !equal(request.headers.get('Authorization')??'','Bearer '+env.NOTIFICATION_KEY))return fail('Unauthorized.',401);
    const after=Number(new URL(request.url).searchParams.get('after')||0);
    if(!Number.isSafeInteger(after)||after<0)return fail('Invalid cursor.');
    const events=await all(env,'SELECT rowid AS cursor,* FROM family_events WHERE rowid>? ORDER BY rowid LIMIT 100',after);
    return reply({events:await Promise.all(events.map(async item=>{
      const data=await familyData(env,item.family_id);
      const lines=data.players.flatMap(player=>player.entries.map(entry=>player.name+' · '+entry.category+' · ₹'+entry.fee+' · '+entry.state));
      const heading={registration_summary:'Registration summary',organizer_payment_review:'Payment awaiting approval',
        family_receipt:'UPI payment approved',calendar_invite:'Tournament calendar reminder',
        organizer_category_full:'Category is full',organizer_promoted:'Waitlist entry promoted',
        parent_promoted:'Your waitlist entry is confirmed',confirmed_withdrawal:'Confirmed entry withdrawn'};
      const subject='The Shuttle Masters — '+(heading[item.kind]??item.kind);
      const message=[subject,item.category, ...lines,'Registration total: ₹'+data.family.total,
        'Pool and early rounds: one flat 15-point set. Semi-finals and final: best of three 15-point sets.',
        'Confirmed entries are non-refundable (₹0).',item.refund_rupees===0?'Refund on withdrawal: ₹0.':null].filter(Boolean).join('\n');
      return {...item,notification:{subject,emailText:message,whatsAppText:message},
      guardian:data.family.guardian,email:data.family.email,phone:data.family.phone,total:data.family.total,utr:data.family.approved_utr,
      players:data.players.map(player=>({name:player.name,entries:player.entries})),organizerPhone:'+918668478580',organizerEmail:organizerEmail(env),
      calendar:{start:'2027-01-10T08:30:00+05:30',end:'2027-01-10T17:00:00+05:30'}
    };}))});
  }
  if(!path.startsWith('/api/organizer/'))return fail('Page unavailable.',404);
  if(!await authorized(request,env))return fail('Sign in to the organizer dashboard.',401);
  if(path==='/api/organizer/planner')return plannerRoute(request,env.DB);
  if(path==='/api/organizer/logout'&&request.method==='POST')return Response.json({ok:true},{headers:{...headers,'Set-Cookie':cookie('')+'; Max-Age=0'}});
  if(path==='/api/organizer/overview'&&request.method==='GET')return overview(env);
  if(path==='/api/organizer/approve'&&request.method==='POST')return approve(request,env);
  if(path==='/api/organizer/check-in'&&request.method==='POST'){
    const {id}=await request.json();
    const result=await query(env,`UPDATE family_players SET checked_in_at=COALESCE(checked_in_at,CURRENT_TIMESTAMP)
      WHERE id=? AND EXISTS(SELECT 1 FROM family_entries WHERE player_id=? AND state='confirmed')`,id,id).run();
    return result.meta.changes?reply({ok:true}):fail('A confirmed category is required.',409);
  }
  if(path==='/api/organizer/release'&&request.method==='POST'){
    if(Date.now()>=cutoff)return fail('The withdrawal deadline has passed.',409);
    const {id,category,noRefund}=await request.json();
    if(noRefund!==true)return fail('Confirm the ₹0 refund before releasing this entry.');
    if(!uuid.test(id??'')||!categories.includes(category))return fail('Invalid category.');
    const result=await query(env,"UPDATE family_entries SET state='withdrawn' WHERE player_id=? AND category=? AND state='confirmed' AND NOT EXISTS(SELECT 1 FROM tournament_draws d WHERE d.category=family_entries.category AND json_extract(d.plan,'$.locked')=1)",id,category).run();
    return result.meta.changes?reply({ok:true,refundRupees:0}):fail('No confirmed place can be released after its draw is locked.',409);
  }
  const attachment=path.match(/^\/api\/organizer\/attachment\/(age|payment)\/([0-9a-f-]+)$/);
  if(attachment&&request.method==='GET'&&uuid.test(attachment[2])){
    const doc=await env.BUCKET.get('family-'+attachment[1]+'/'+attachment[2]);
    if(!doc)return fail('No attachment uploaded.',404);
    const ext=doc.customMetadata.ext;
    return new Response(doc.body,{headers:{...headers,'Content-Type':uploadTypes[ext],'Content-Disposition':'attachment; filename="proof.'+ext+'"'}});
  }
  return fail('Page unavailable.',404);
}
