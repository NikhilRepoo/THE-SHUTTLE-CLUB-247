const response=(data,status=200)=>Response.json(data,{status,headers:{'Cache-Control':'no-store'}});
const error=(message,status=400)=>response({message},status);
const statement=(db,sql,...params)=>db.prepare(sql).bind(...params);

function shuffled(players){
  const draw=[...players], random=new Uint32Array(1);
  for(let i=draw.length-1;i>0;i--){
    const bound=i+1,limit=Math.floor(2**32/bound)*bound;
    do{crypto.getRandomValues(random);}while(random[0]>=limit);
    const j=random[0]%bound;
    [draw[i],draw[j]]=[draw[j],draw[i]];
  }
  return draw;
}
function roundRobin(players){
  const order=[...players];
  if(order.length%2)order.push(null);
  const matches=[];
  for(let round=1;round<order.length;round++){
    for(let i=0;i<order.length/2;i++){
      const a=order[i],b=order[order.length-1-i];
      if(a&&b)matches.push({round,a:a.id,b:b.id});
    }
    order.splice(1,0,order.pop());
  }
  return matches;
}
export function createPlan(roster){
  const players=shuffled(roster);
  const count=players.length===16?4:players.length>=8?2:1;
  const groups=Array.from({length:count},(_,index)=>({name:String.fromCharCode(65+index),players:[]}));
  players.forEach((player,index)=>groups[index%count].players.push(player));
  const matches=[];
  for(const group of groups){
    const rounds=roundRobin(group.players);
    const cycles=players.length===2?3:players.length===3?2:1;
    for(let cycle=0;cycle<cycles;cycle++)for(const match of rounds){
      matches.push({id:'P'+(matches.length+1),stage:'pool',group:group.name,...match,
        round:match.round+cycle*(group.players.length%2?group.players.length:group.players.length-1)});
    }
  }
  return {locked:false,groups,matches,champion:null};
}
export function standings(plan){
  return plan.groups.map(group=>{
    const stats=group.players.map((player,index)=>({...player,index,played:0,wins:0,pointsFor:0,pointsAgainst:0}));
    const byId=Object.fromEntries(stats.map(row=>[row.id,row]));
    for(const match of plan.matches.filter(match=>match.stage==='pool'&&match.group===group.name&&match.winner)){
      const [a,b]=[byId[match.a],byId[match.b]];
      const [x,y]=match.games[0];
      a.played++;b.played++;
      byId[match.winner].wins++;
      a.pointsFor+=x;a.pointsAgainst+=y;b.pointsFor+=y;b.pointsAgainst+=x;
    }
    return {name:group.name,rows:stats.sort((a,b)=>b.wins-a.wins||
      (b.pointsFor-b.pointsAgainst)-(a.pointsFor-a.pointsAgainst)||b.pointsFor-a.pointsFor||a.index-b.index)};
  });
}
function addMatch(plan,id,stage,a,b){plan.matches.push({id,stage,a,b});}
function advance(plan){
  if(plan.matches.some(match=>!match.winner))return;
  const final=plan.matches.find(match=>match.stage==='final');
  if(final){plan.champion=final.winner;return;}
  const semifinals=plan.matches.filter(match=>match.stage==='semifinal');
  if(semifinals.length){addMatch(plan,'F','final',semifinals[0].winner,semifinals[1].winner);return;}
  const ranked=standings(plan).map(group=>group.rows.map(row=>row.id));
  if(ranked.length===4){
    addMatch(plan,'SF1','semifinal',ranked[0][0],ranked[3][0]);
    addMatch(plan,'SF2','semifinal',ranked[1][0],ranked[2][0]);
  }else if(ranked.length===2){
    addMatch(plan,'SF1','semifinal',ranked[0][0],ranked[1][1]);
    addMatch(plan,'SF2','semifinal',ranked[1][0],ranked[0][1]);
  }else if(ranked[0].length>=4){
    addMatch(plan,'SF1','semifinal',ranked[0][0],ranked[0][3]);
    addMatch(plan,'SF2','semifinal',ranked[0][1],ranked[0][2]);
  }else if(ranked[0].length===3){addMatch(plan,'F','final',ranked[0][0],ranked[0][1]);}
  else{plan.champion=ranked[0][0];}
}
export function recordScore(plan,id,games){
  const match=plan.matches.find(match=>match.id===id);
  if(!match||match.winner||!Array.isArray(games))return false;
  const pool=match.stage==='pool',target=15;
  if(pool?games.length!==1:games.length<2||games.length>3)return false;
  const wins=[0,0];
  for(const pair of games){
    if(wins.includes(2)||!Array.isArray(pair)||pair.length!==2||
       pair.some(n=>!Number.isInteger(n)||n<0||n>target)||Math.max(...pair)!==target||pair[0]===pair[1])return false;
    wins[pair[0]>pair[1]?0:1]++;
  }
  if(!pool&&!wins.includes(2))return false;
  match.games=games;match.winner=wins[0]>wins[1]?match.a:match.b;
  advance(plan);
  return true;
}
const tournamentCategories=['BOYS','GIRLS'].flatMap(division=>[9,11,13,15,17].map(age=>division+' SINGLES U'+age));
async function roster(db,category){
  return (await statement(db,`SELECT p.id,p.name FROM family_players p JOIN family_entries e ON e.player_id=p.id
    WHERE e.category=? AND e.state='confirmed' ORDER BY p.id`,category).all()).results;
}
export async function plannerRoute(request,db){
  const url=new URL(request.url),category=url.searchParams.get('category');
  if(!tournamentCategories.includes(category))return error('Choose a tournament category.');
  const row=await statement(db,'SELECT revision,plan FROM tournament_draws WHERE category=?',category).first();
  const rosterNow=await roster(db,category);
  const plan=row?JSON.parse(row.plan):null;
  if(request.method==='GET')return response({plan,revision:row?.revision??0,roster:rosterNow,standings:plan?standings(plan):[]});
  if(request.method!=='POST')return error('Unsupported action.',405);
  const input=await request.json();
  if(input.revision!==(row?.revision??0))return error('The draw changed. Refresh and try again.',409);
  let updated=plan;
  if(input.action==='shuffle'){
    if(plan?.locked)return error('The draw is already locked.',409);
    if(rosterNow.length<2||rosterNow.length>16)return error('Draws require 2–16 confirmed players.',409);
    updated=createPlan(rosterNow);
  }else if(input.action==='lock'&&plan&&!plan.locked){
    if(plan.groups.flatMap(group=>group.players.map(p=>p.id)).sort().join()!==rosterNow.map(p=>p.id).sort().join()){
      return error('The confirmed roster changed. Shuffle again before locking.',409);
    }
    plan.locked=true;
  }else if(input.action==='score'&&plan?.locked){
    if(!recordScore(plan,input.match,input.games))return error('Enter a valid score for an unscored match. Pool: one flat game to 15. Playoffs: best of three to 15.');
  }else{return error('This action is unavailable for the current draw.',409);}
  const result=row
    ? await statement(db,'UPDATE tournament_draws SET plan=?,revision=revision+1 WHERE category=? AND revision=?',JSON.stringify(updated),category,row.revision).run()
    : await statement(db,'INSERT OR IGNORE INTO tournament_draws(category,plan) VALUES(?,?)',category,JSON.stringify(updated)).run();
  if(!result.meta.changes)return error('The draw changed. Refresh and try again.',409);
  return response({plan:updated,revision:(row?.revision??0)+1,roster:rosterNow,standings:standings(updated)});
}
