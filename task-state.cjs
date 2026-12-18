'use strict';
async function hasRunningTasks(connection, report=()=>{}) {
  const loaded=await connection.sendAppServerRequest('thread/loaded/list',{});
  for(const entry of loaded?.data??[]) {
    const id=typeof entry==='string'?entry:entry.id;
    if(!id){report('unknown-thread');return true;}
    const result=await connection.sendAppServerRequest('thread/read',{threadId:id,includeTurns:false});
    const thread=result?.thread;
    if(!thread){report('missing-thread');return true;}
    if(thread.status?.type==='active'||thread.turns?.some(turn=>turn.status==='inProgress')){report('active-task');return true;}
    if(!Array.isArray(thread.turns)&&thread.status?.type!=='idle'){report('unknown-status');return true;}
  }
  return false;
}
module.exports={hasRunningTasks};
