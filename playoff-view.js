export function playoffData(plan) {
  const semis = plan.matches.filter(match => match.stage === 'semifinal');
  const final = plan.matches.find(match => match.stage === 'final');
  const participants = plan.groups.flatMap(group => group.players).map(player => ({id:player.id, tournament_id:0, name:player.name}));
  const matches = [];
  const opponent = (match, side) => {
    const id = match?.[side] ?? null;
    if (!match?.winner) return {id};
    const index = side === 'a' ? 0 : 1;
    return {
      id,
      score:match.games.filter(game => game[index] > game[1-index]).length,
      result:match.winner === id ? 'win' : 'loss'
    };
  };
  function add(match, round, number) {
    const left = opponent(match,'a'), right = opponent(match,'b');
    matches.push({
      id:matches.length+1, stage_id:0, group_id:0, round_id:round, number, child_count:0,
      status:match?.winner ? 4 : left.id && right.id ? 2 : 0,
      opponent1:left, opponent2:right
    });
  }
  if(semis.length===2) {
    semis.forEach((match,index)=>add(match,1,index+1));
    add(final,2,1);
  } else if(final) {
    add(final,1,1);
  } else {
    return null;
  }
  return {
    stages:[{id:0,tournament_id:0,name:'Playoffs',type:'single_elimination',number:1,settings:{size:semis.length===2?4:2}}],
    matches, matchGames:[], participants
  };
}
