import { viewerAssets } from './viewer-assets.js';
import { familyRoutes } from './family.mjs';
import { page, admin, statusPage, legacyAdmin } from './pages.js';
import { images } from './images.js';

const ageGroups = [9, 11, 13, 15, 17].map((age,index,ages)=>({
  age,
  after: (2027-age)+'-01-10',
  through: index ? (2027-ages[index-1])+'-01-10' : '2027-01-10'
}));
const categories = Object.fromEntries(ageGroups.flatMap(group =>
  ['BOYS','GIRLS'].map(division=>[division+' SINGLES U'+group.age,group])
));
const options = Object.entries(categories).map(([label,{after,through}]) =>
  '<option data-after="'+after+'" data-through="'+through+'" value="'+label+'">'+label+'</option>'
).join('');
const fee = 24900;
const cutoffIso = '2026-12-31T18:30:00.000Z';
const deadline = Date.parse('2027-01-01T00:00:00+05:30');
const limit = 10 * 1024 * 1024;
const idPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const sensitive = {'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'};
const json = (message, status = 200) => Response.json({message}, {status, headers:sensitive});
const calendarDetails = {
  text: 'The Shuttle Masters — registration confirmed',
  dates: '20270110T030000Z/20270110T113000Z',
  ctz: 'Asia/Kolkata',
  location: 'Pune',
  details: 'Payment verified. Report at 8:30 AM IST. Matches start at 9:00 AM. Bring valid age proof.'
};
const calendarLink = 'https://calendar.google.com/calendar/render?' +
  new URLSearchParams({action:'TEMPLATE', ...calendarDetails});

const entryRows = async (env,id) => {
  const {results} = await env.DB.prepare(`SELECT e.*,
    CASE WHEN e.state='waitlisted' THEN (
      SELECT COUNT(*) FROM category_entries q WHERE q.category=e.category AND q.state='waitlisted'
      AND (q.queued_at<e.queued_at OR (q.queued_at=e.queued_at AND q.registration_id<=e.registration_id))
    ) END AS position
    FROM category_entries e WHERE e.registration_id=? ORDER BY e.category`).bind(id).all();
  return results;
};

async function registrationStatus(request, env) {
  const {id} = await request.json();
  if (!idPattern.test(id ?? '')) return json('Registration unavailable.',404);
  const row = await env.DB.prepare('SELECT status,total_paise,paid_at FROM registrations WHERE id=?').bind(id).first();
  if (!row) return json('Registration unavailable.',404);
  const entries = await entryRows(env,id);
  return Response.json({status:row.status, total:row.total_paise, paidAt:row.paid_at, entries,
    refundable:Date.now()<deadline, checkoutAvailable:!!env.CHECKOUT_ADAPTER_URL && !!env.CHECKOUT_ADAPTER_KEY && !row.paid_at && entries.some(entry=>entry.state==='pending') && Date.now()<deadline, calendar:(entries.length ? entries.some(e=>e.state==='confirmed') : row.status==='verified') ? calendarLink : null
  },{headers:sensitive});
}

async function availability(env) {
  const {results}=await env.DB.prepare(`SELECT category, COUNT(*) AS count FROM (
    SELECT category FROM category_entries WHERE state='confirmed'
    UNION ALL SELECT category FROM registrations WHERE status='verified' AND total_paise IS NULL
  ) GROUP BY category`).all();
  return Response.json(Object.fromEntries(results.map(({category,count})=>[category,count])),{headers:sensitive});
}

async function withdraw(request,env) {
  const {id, selected, agree, refundExpected}=await request.json();
  if (!idPattern.test(id??'') || agree!==true || !Array.isArray(selected) || !selected.length ||
      new Set(selected).size!==selected.length || selected.some(category=>!Object.hasOwn(categories,category))) {
    return json('Choose categories and confirm the withdrawal policy.',400);
  }
  const now=new Date().toISOString();
  if (refundExpected !== (now<cutoffIso)) return json('The refund cutoff has passed. Refresh the status and confirm the updated policy.',409);
  const queries=selected.map(category=>env.DB.prepare(`UPDATE category_entries
    SET state='withdrawn',withdrawn_at=?,
    refund_paise=CASE WHEN ?<? AND state IN ('confirmed','waitlisted') THEN fee_paise ELSE 0 END,
    refund_status=CASE WHEN ?<? AND state IN ('confirmed','waitlisted') THEN 'pending' ELSE 'none' END
    WHERE registration_id=? AND category=? AND state IN ('confirmed','waitlisted')`)
    .bind(now,now,cutoffIso,now,cutoffIso,id,category));
  const changes=await env.DB.batch(queries);
  return changes.some(result=>result.meta.changes)
    ? json('Withdrawal recorded. Check the category-level refund status below.')
    : json('These categories are already withdrawn or unavailable.',409);
}

async function confirmPayment(request,env,id) {
  const {reference, amount}=await request.json();
  if (typeof reference!=='string' || !/^[A-Za-z0-9_-]{6,80}$/.test(reference) || !Number.isInteger(amount)) {
    return json('Enter the bank transaction reference and exact amount received in rupees.',400);
  }
  const row=await env.DB.prepare('SELECT total_paise,payment_ref FROM registrations WHERE id=?').bind(id).first();
  if (!row?.total_paise || amount*100!==row.total_paise) return json('The amount received must equal the registration total.',409);
  if (row.payment_ref) return row.payment_ref===reference ? json('Payment already recorded.') : json('Payment already recorded with another reference.',409);
  if (await env.DB.prepare('SELECT id FROM registrations WHERE payment_ref=?').bind(reference).first()) return json('This transaction reference is already recorded.',409);
  const now=new Date().toISOString();
  const queries=[
    env.DB.prepare(`UPDATE registrations SET payment_ref=?,paid_at=?,status='verified'
      WHERE id=? AND payment_ref IS NULL AND EXISTS(SELECT 1 FROM category_entries WHERE registration_id=?)
      AND NOT EXISTS(SELECT 1 FROM category_entries WHERE registration_id=? AND state<>'pending')`).bind(reference,now,id,id,id),
    env.DB.prepare(`UPDATE category_entries AS e SET queued_at=?,
      state=CASE WHEN (
        (SELECT COUNT(*) FROM category_entries c WHERE c.category=e.category AND c.state='confirmed') +
        (SELECT COUNT(*) FROM registrations r WHERE r.category=e.category AND r.status='verified' AND r.total_paise IS NULL)
      )<16 THEN 'confirmed' ELSE 'waitlisted' END
      WHERE registration_id=? AND state='pending' AND EXISTS(
        SELECT 1 FROM registrations WHERE id=? AND payment_ref=? AND paid_at=?
      )`).bind(now,id,id,reference,now),
    env.DB.prepare(`INSERT OR IGNORE INTO registration_events(id,registration_id,kind,category,state)
      SELECT e.registration_id || ':paid:' || e.category,e.registration_id,e.state,e.category,e.state
      FROM category_entries e JOIN registrations r ON r.id=e.registration_id
      WHERE r.id=? AND r.payment_ref=? AND e.state IN ('confirmed','waitlisted')`).bind(id,reference)
  ];
  try {
    const [result]=await env.DB.batch(queries);
    return result.meta.changes ? json('Payment recorded. Category placements updated.') : json('Payment could not be applied to this registration. Reconcile it with the organizer.',409);
  } catch(error) {
    if (String(error.message).includes('UNIQUE constraint failed')) return json('This transaction reference is already recorded.',409);
    throw error;
  }
}

async function checkout(request,env) {
  if (!env.CHECKOUT_ADAPTER_URL || !env.CHECKOUT_ADAPTER_KEY) return json('Gateway checkout is not configured. Follow the UPI instructions.',503);
  if (Date.now()>=deadline) return json('Online checkout has closed.',409);
  const {id}=await request.json();
  if (!idPattern.test(id??'')) return json('Registration unavailable.',404);
  const row=await env.DB.prepare('SELECT total_paise,payment_ref FROM registrations WHERE id=?').bind(id).first();
  const entries=await entryRows(env,id);
  if (!row?.total_paise || row.payment_ref || !entries.length || entries.some(entry=>entry.state!=='pending')) return json('Checkout is unavailable for this registration.',409);
  const adapter=await fetch(env.CHECKOUT_ADAPTER_URL,{method:'POST',headers:{
    Authorization:'Bearer '+env.CHECKOUT_ADAPTER_KEY,'Content-Type':'application/json'
  },body:JSON.stringify({registrationId:id,amountPaise:row.total_paise,currency:'INR',
    items:entries.map(entry=>({category:entry.category,amountPaise:entry.fee_paise})),
    expiresAt:cutoffIso,returnUrl:new URL('/registration-status#'+id,request.url).href})});
  if (!adapter.ok) return json('Checkout is temporarily unavailable. Please try again.',502);
  const {url}=await adapter.json();
  if (typeof url!=='string' || !url.startsWith('https://')) return json('Checkout URL unavailable.',502);
  return Response.json({url},{headers:sensitive});
}

async function paymentWebhook(request,env) {
  if (!env.PAYMENT_WEBHOOK_SECRET) return json('Payment integration is unavailable.',503);
  const raw=await request.text();
  const signature=request.headers.get('X-Payment-Signature')??'';
  if (!/^[0-9a-f]{64}$/i.test(signature)) return json('Invalid signature.',401);
  const encoder=new TextEncoder();
  const key=await crypto.subtle.importKey('raw',encoder.encode(env.PAYMENT_WEBHOOK_SECRET),{name:'HMAC',hash:'SHA-256'},false,['verify']);
  const valid=await crypto.subtle.verify('HMAC',key,Uint8Array.from(signature.match(/../g),hex=>parseInt(hex,16)),encoder.encode(raw));
  if (!valid) return json('Invalid signature.',401);
  let data;
  try {data=JSON.parse(raw);} catch {return json('Invalid payment event.',400);}
  if (data?.status!=='captured' || data.currency!=='INR' || !idPattern.test(data.registrationId??'') ||
      !Number.isSafeInteger(data.amountPaise)) return json('Invalid payment event.',400);
  return confirmPayment({json:async()=>({reference:data.paymentId,amount:data.amountPaise/100})},env,data.registrationId);
}

async function refundProcessed(request,env,id) {
  const {category}=await request.json();
  if (!Object.hasOwn(categories,category)) return json('Category unavailable.',400);
  const result=await env.DB.prepare("UPDATE category_entries SET refund_status='processed' WHERE registration_id=? AND category=? AND refund_status='pending'").bind(id,category).run();
  return result.meta.changes ? json('Refund marked processed.') : json('No pending refund for this category.',409);
}

async function notificationEvents(request,env) {
  if (!env.NOTIFICATION_KEY || request.headers.get('Authorization')!=='Bearer '+env.NOTIFICATION_KEY) return json('Unauthorized.',401);
  const after=Number(new URL(request.url).searchParams.get('after')||0);
  if (!Number.isSafeInteger(after) || after<0) return json('Invalid cursor.',400);
  const {results}=await env.DB.prepare(`SELECT ev.rowid AS cursor,ev.id,ev.kind,ev.category,ev.state,ev.refund_paise,ev.created_at,
    r.id AS registration_id,r.player,r.phone,r.email,r.total_paise,r.paid_at,
    (SELECT json_group_array(json_object('category',e.category,'fee_paise',e.fee_paise,'state',e.state))
     FROM category_entries e WHERE e.registration_id=r.id) AS items
    FROM registration_events ev JOIN registrations r ON r.id=ev.registration_id
    WHERE ev.rowid>? ORDER BY ev.rowid LIMIT 100`).bind(after).all();
  return Response.json({events:results.map(event=>({...event,items:JSON.parse(event.items),
    hostWhatsApp:'+918668478580',hostEmail:'thshuttleclub247@gmail.com'}))},{headers:sensitive});
}

const html = contents => new Response(contents,{headers:{...sensitive,'Content-Type':'text/html; charset=utf-8'}});

function extension(bytes) {
  if (bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) return 'jpg';
  if ([137,80,78,71,13,10,26,10].every((byte,i)=>bytes[i]===byte)) return 'png';
  if ([37,80,68,70,45].every((byte,i)=>bytes[i]===byte)) return 'pdf';
}

async function register(request, env) {
  if (Date.now() >= deadline) return json('Registration has closed.', 409);
  if (Number(request.headers.get('Content-Length')) > 2 * limit + 65536) return json('Choose attachments up to 10 MB each.',413);
  if (!request.headers.get('Content-Type')?.startsWith('multipart/form-data;')) return json('Submit the registration form with a payment file.',400);
  const fields = await request.formData();
  const value = key => typeof fields.get(key) === 'string' ? fields.get(key).trim() : '';
  const [id,email,player,dob,guardian,phone,gender,terms] = ['id','email','player','dob','guardian','phone','gender','terms'].map(value);
  const selected=fields.getAll('category');
  const division=gender==='male'?'BOYS':gender==='female'?'GIRLS':null;
  const paymentMode = value('paymentMode');
  if (paymentMode && !['upi_link','upi_qr','upi_id','other'].includes(paymentMode)) return json('Choose a valid payment method.',400);
  const mobile = phone.replace(/[ -]/g,'');
  if (!idPattern.test(id) || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length>254 || !player || player.length>120 || !guardian || guardian.length>120 || !/^(?:\+?91)?[6-9]\d{9}$/.test(mobile) || terms!=='on' || !division || !selected.length || new Set(selected).size!==selected.length) return json('Check the required fields and enter a valid WhatsApp number.',400);
  const date = new Date(dob);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dob) || !Number.isFinite(+date) || date.toISOString().slice(0,10)!==dob || dob>new Date().toISOString().slice(0,10) || dob>'2027-01-10') return json('Enter a valid date of birth.',400);
  if (selected.some(category=>!Object.hasOwn(categories,category) || !category.startsWith(division+' ') || dob<=categories[category].after)) {
    return json('Choose categories for your gender at your age group or above.',400);
  }
  const attachments = [];
  for (const [field, key] of [['proof', id], ['ageProof', 'age-proof/'+id]]) {
    const file = fields.get(field);
    if (!(file instanceof File) || !file.size) continue;
    if (file.size > limit) return json('Choose attachments up to 10 MB each.',413);
    const bytes = new Uint8Array(await file.arrayBuffer());
    const ext = extension(bytes);
    if (!ext) return json('Upload attachments as JPG, PNG or PDF.',400);
    attachments.push({key, bytes, ext});
  }
  const saved = await env.DB.prepare('SELECT total_paise FROM registrations WHERE id=?').bind(id).first();
  if (saved) return Response.json({message:'Registration already received. Use your private status link.',total:saved.total_paise},{headers:sensitive});
  for (const {key,bytes,ext} of attachments) {
    await env.BUCKET.put(key,bytes,{onlyIf:{etagDoesNotMatch:'*'},customMetadata:{ext}});
  }
  const total=selected.length*fee;
  try {
    await env.DB.batch([
      env.DB.prepare('INSERT INTO registrations (id,email,player,dob,guardian,phone,category,payment_mode,gender,total_paise) VALUES (?,?,?,?,?,?,?,?,?,?)')
        .bind(id,email,player,dob,guardian,mobile,selected[0],paymentMode || null,gender,total),
      ...selected.map(category=>env.DB.prepare('INSERT INTO category_entries (registration_id,category) VALUES (?,?)').bind(id,category)),
      env.DB.prepare("INSERT INTO registration_events(id,registration_id,kind) VALUES (?,?,'submitted')").bind(id+':submitted',id)
    ]);
  } catch(error) {
    const existing=await env.DB.prepare('SELECT total_paise FROM registrations WHERE id=?').bind(id).first();
    if (!existing) throw error;
    return Response.json({message:'Registration already received. Use your private status link.',total:existing.total_paise},{headers:sensitive});
  }
  return Response.json({message:'Registration received. Category placement is assigned after payment verification. Save your private status link.',total},{status:201,headers:sensitive});
}

async function review(request, env, path) {
  if (!env.REVIEW_KEY || request.headers.get('Authorization') !== 'Bearer '+env.REVIEW_KEY) return json('Enter the organizer access key.',401);
  if (path === '/review/api' && request.method === 'GET') {
    const [registrations, totals] = await env.DB.batch([
      env.DB.prepare(`SELECT r.*, (SELECT json_group_array(json_object('category',e.category,'state',e.state,'refund_paise',e.refund_paise,'refund_status',e.refund_status)) FROM category_entries e WHERE e.registration_id=r.id) AS entries FROM registrations r ORDER BY created_at DESC LIMIT 500`),
      env.DB.prepare('SELECT status, COUNT(*) AS count FROM registrations GROUP BY status')
    ]);
    return Response.json({rows:registrations.results, totals:totals.results},{headers:sensitive});
  }
  const [, , , id, type] = path.split('/');
  if (idPattern.test(id??'') && type==='refund-processed' && request.method==='POST') return refundProcessed(request,env,id);
  if (idPattern.test(id??'') && type==='confirm-payment' && request.method==='POST') return confirmPayment(request,env,id);
  if (!idPattern.test(id ?? '') || request.method !== 'GET') return json('Registration unavailable.',404);
  if (type === undefined || type === 'age-proof') {
    const ageProof = type === 'age-proof';
    const document = await env.BUCKET.get(ageProof ? 'age-proof/'+id : id);
    if (!document) return json('No attachment was uploaded.',404);
    const name = ageProof ? 'age-proof' : 'payment-proof';
    const mime = {jpg:'image/jpeg',png:'image/png',pdf:'application/pdf'};
    const contentType = Object.hasOwn(mime,document.customMetadata.ext) ? mime[document.customMetadata.ext] : 'application/octet-stream';
    return new Response(document.body,{headers:{...sensitive,'Content-Type':contentType,
      'Content-Disposition':'attachment; filename="'+name+'.'+document.customMetadata.ext+'"'}});
  }
  return json('Page unavailable.',404);
}

export default {async fetch(request,env) {
  const {pathname} = new URL(request.url);
  try {
    if(request.method==='GET'&&Object.hasOwn(viewerAssets,pathname)){
      const type=pathname.endsWith('.css')?'text/css':pathname.endsWith('.txt')?'text/plain':'text/javascript';
      return new Response(viewerAssets[pathname],{headers:{'Content-Type':type+'; charset=utf-8',
        'Cache-Control':'public, max-age=3600','X-Content-Type-Options':'nosniff'}});
    }
    if(pathname.startsWith('/api/family/')||pathname.startsWith('/api/organizer/'))return await familyRoutes(request,env,pathname);
    if (request.method === 'GET' && Object.hasOwn(images, pathname)) {
      const bytes = Uint8Array.from(atob(images[pathname]), character => character.charCodeAt(0));
      return new Response(bytes, {headers: {...sensitive, 'Content-Type': 'image/webp', 'Cache-Control': 'public, max-age=3600'}});
    }
    if (pathname==='/' && request.method==='GET') return html(page.replace('{{OPTIONS}}',options));
    if (pathname==='/registration-status' && request.method==='GET') return html(statusPage.replace('{{DEMO_MODE}}', env.DEMO_MODE==='1'?'true':'false'));
    if (pathname==='/api/registration-status' && request.method==='POST') return await registrationStatus(request,env);
    if(pathname==='/legacy-admin' && request.method==='GET')return html(legacyAdmin);
    if ((pathname==='/admin' || pathname==='/review') && request.method==='GET') return html(admin);
    if (pathname==='/api/checkout' && request.method==='POST') return await checkout(request,env);
    if (pathname==='/api/payments/webhook' && request.method==='POST') return await paymentWebhook(request,env);
    if (pathname==='/api/notifications' && request.method==='GET') return await notificationEvents(request,env);
    if (pathname==='/api/categories' && request.method==='GET') {
      const {results}=await env.DB.prepare("SELECT category,COUNT(*) AS count FROM family_entries WHERE state='confirmed' GROUP BY category").all();
      const counts=await (await availability(env)).json();
      for(const row of results)counts[row.category]=(counts[row.category]??0)+row.count;
      return Response.json(counts,{headers:sensitive});
    }
    if (pathname==='/api/withdraw' && request.method==='POST') return json('Contact the organizer for registration changes.',410);
    if (pathname==='/api/register' && request.method==='POST') return json('Use the family registration form.',410);
    if (pathname==='/review/api' || pathname.startsWith('/review/api/')) return await review(request,env,pathname);
    return json('Page unavailable.',404);
  } catch(error) {
    console.error(error.name);
    return json('The request could not be completed. Please try again.',500);
  }
}};
