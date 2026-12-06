// Local-only deterministic model fixture for browser acceptance. Never packaged.
import http from 'node:http';
import {randomUUID} from 'node:crypto';
const server=http.createServer(async(req,res)=>{
  try{
    const chunks=[];for await(const chunk of req)chunks.push(chunk);const input=JSON.parse(Buffer.concat(chunks));
    const last=input.messages.at(-1),user=input.messages.findLast(m=>m.role==='user')?.content||'';
    let message={role:'assistant',content:'本地验收模型已收到真实工具结果。'};
    let name,args;
    if(input.tool_choice?.function?.name==='queryState'){name='queryState';args={entityType:'tasks'};}
    else if(last.role!=='tool'){
      if(user.includes('格式错误')){name='addTask';args='invalid-json';}
      else if(user.includes('周目标')){name='setWeeklyGoal';args={title:'验收：AI 周目标',weekStartDate:'2026-10-26',dailyMinutes:[0,0,30,0,0,0,0]};}
      else if(user.includes('资料')){name='updateUserProfile';args={nickname:'验收记录者',dailyStudyGoal:3};}
      else if(user.includes('完成')){
        const context=JSON.parse(input.messages[0].content.split('\n').at(-1));
        name='editTask';args={taskId:context.tasks.find(t=>t.title==='验收：模板词汇')?.id,completed:true};
      }else{name='addTask';args={title:user.includes('取消')?'验收：应取消的 AI 提案':'验收：AI 新增任务',subject:'英语',scheduledDate:'2026-10-28'};}
    }
    if(name)message={role:'assistant',content:'请核对以下提案。',tool_calls:[{id:'qa-'+randomUUID(),type:'function',function:{name,arguments:typeof args==='string'?args:JSON.stringify(args)}}]};
    res.writeHead(200,{'Content-Type':'application/json'});res.end(JSON.stringify({choices:[{message}]}));
  }catch{res.writeHead(500);res.end('{}');}
});
server.listen(0,'127.0.0.1',()=>console.log('QA_MODEL_URL=http://127.0.0.1:'+server.address().port+'/v1'));
process.on('SIGINT',()=>server.close(()=>process.exit()));
