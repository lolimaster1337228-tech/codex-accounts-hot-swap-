'use strict';
async function hasRunningTasks(connection) {
  const loaded=await connection.sendAppServerRequest('thread/loaded/list',{});
  for(const entry of loaded?.data??[]) {
    const id=typeof entry==='string'?entry:entry.id;
    if(!id)return true;
    const result=await connection.sendAppServerRequest('thread/read',{threadId:id,includeTurns:false});
    const thread=result?.thread;
    if(!thread)return true;
    if(thread.status?.type==='active'||thread.turns?.some(turn=>turn.status==='inProgress'))return true;
    if(!Array.isArray(thread.turns)&&thread.status?.type!=='idle')return true;
  }
  return false;
}
module.exports={hasRunningTasks};
