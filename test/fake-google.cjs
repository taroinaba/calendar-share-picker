// Googleの各サービスの代わり。本物のアカウントなしで src/Code.gs を動かすためのもの
process.env.TZ='Asia/Tokyo';
const vm=require('vm'),fs=require('fs'),crypto=require('crypto');
exports.make=(nowStr)=>{
 let now=new Date(nowStr).getTime();const RD=Date;
 class FD extends RD{constructor(...a){a.length?super(...a):super(now)}static now(){return now}}
 const props={},push=[],trig=[],cals={},evs={},w={ins:0,upd:0,del:0};let seq=0;const fail={};let page=3;
 const NF=()=>{throw new Error('API call to calendar failed with error: Not Found')};
 const addCal=(id,summary,color,role='owner')=>{cals[id]={id,summary,backgroundColor:color,accessRole:role};evs[id]=[];return cals[id]};
 const pt=p=>p.date?RD.parse(p.date+'T00:00:00+09:00'):RD.parse(p.dateTime);
 const f=(d,z,p)=>{const j=new RD(new RD(d).getTime()+9*36e5).toISOString();return {'yyyy-MM-dd':j.slice(0,10),'HH:mm':j.slice(11,16),'M/d HH:mm':+j.slice(5,7)+'/'+ +j.slice(8,10)+' '+j.slice(11,16),"yyyy-MM-dd'T'00:00:00XXX":j.slice(0,10)+'T00:00:00+09:00'}[p]};
 const J=x=>JSON.parse(JSON.stringify(x));
 const P={getProperty:k=>props[k]??null,setProperty:(k,v)=>{props[k]=String(v)},setProperties:o=>{for(const k in o)props[k]=String(o[k])},deleteProperty:k=>{delete props[k]},getProperties:()=>({...props})};
 let locked=false;
 const ctx={console,Date:FD,JSON,Math,Object,String,Number,Error,
 PropertiesService:{getScriptProperties:()=>P},Session:{getScriptTimeZone:()=>'Asia/Tokyo'},
 Utilities:{formatDate:f,sleep:()=>{},DigestAlgorithm:{SHA_256:1},Charset:{UTF_8:1},getUuid:()=>crypto.randomUUID(),base64EncodeWebSafe:v=>Buffer.from(typeof v==='string'?v:Int8Array.from(v,b=>{if(b<-128||b>127)throw Error('byte');return b})).toString('base64').replace(/\+/g,'-').replace(/\//g,'_'),computeDigest:(a,t)=>[...new Int8Array(crypto.createHash('sha256').update(t).digest())]},
 LockService:{getScriptLock:()=>({tryLock:()=>locked?false:(locked=true),releaseLock:()=>{locked=false}})},
 ScriptApp:{getProjectTriggers:()=>trig.slice(),deleteTrigger:t=>trig.splice(trig.indexOf(t),1),newTrigger:h=>({timeBased:()=>({everyMinutes:m=>({create:()=>trig.push({m,getHandlerFunction:()=>h})})})}),getService:()=>({getUrl:()=>'https://script.google.com/macros/s/TEST/exec'})},
 UrlFetchApp:{fetch:(url,o)=>{push.push({url,...J(o)});return {getResponseCode:()=>g.pushCode}}},BigInt,
 HtmlService:{XFrameOptionsMode:{ALLOWALL:'ALLOWALL'},createHtmlOutputFromFile:()=>{const h={setTitle:()=>h,addMetaTag:()=>h,setXFrameOptionsMode:m=>{h.frame=m;return h},setFaviconUrl:u=>{h.icon=u;return h}};return h}},
 Calendar:{Calendars:{insert:c=>J(addCal('shared'+(++seq),c.summary,'#123456')),get:id=>id==='primary'?{id:'m@example.com'}:cals[id]?J(cals[id]):NF()},
  CalendarList:{list:o=>({items:J(Object.values(cals).filter(c=>c.accessRole==='owner'))})},
  Events:{list:(id,o)=>{if(fail[id])throw new Error('Forbidden');if(!cals[id])NF();let l=evs[id].filter(e=>pt(e.end)>RD.parse(o.timeMin)&&pt(e.start)<RD.parse(o.timeMax));
    if(o.privateExtendedProperty){const [k,v]=o.privateExtendedProperty.split('=');l=l.filter(e=>e.extendedProperties?.private?.[k]===v)}
    const a=+(o.pageToken||0);return {items:J(l.slice(a,a+page)),nextPageToken:l.length>a+page?String(a+page):undefined}},
   insert:(r,id)=>{w.ins++;const e={...J(r),id:'n'+(++seq),updated:new RD(now).toISOString()};evs[id].push(e);return J(e)},
   update:(r,id,eid)=>{w.upd++;const i=evs[id].findIndex(e=>e.id===eid);if(i<0)NF();evs[id][i]={...J(r),id:eid}},
   remove:(id,eid)=>{w.del++;const i=evs[id].findIndex(e=>e.id===eid);if(i<0)NF();evs[id].splice(i,1)}}}};
 vm.createContext(ctx);vm.runInContext(fs.readFileSync(require('path').join(__dirname,'../src/Code.gs'),'utf8'),ctx);
 const day=n=>new RD(now+9*36e5+n*864e5).toISOString().slice(0,10);
 const add=(cal,id,n,t,title,x={})=>{const len=x.len||1;const e={id,status:'confirmed',summary:title,location:'秘密の場所',description:'秘密のメモ',updated:new RD(now-1e6+seq*1000).toISOString(),
  start:t?{dateTime:day(n)+'T'+t+':00+09:00',timeZone:'Asia/Tokyo'}:{date:day(n)},end:t?{dateTime:day(n)+'T'+t.slice(0,2)+':59:00+09:00',timeZone:'Asia/Tokyo'}:{date:day(n+len)}};seq++;if(x.ser)e.recurringEventId=x.ser;evs[cal].push(e);return e};
 const g={pushCode:201,ctx,props,push,trig,cals,evs,w,fail,addCal,add,day,go:ms=>now+=ms,setNow:s=>now=new RD(s).getTime(),
  call:(fn,...a)=>{if(/_$/.test(fn))throw Error('private');const r=ctx[fn](...J(a));return r===undefined?null:J(r)}};return g};
exports.fill=g=>{const {addCal:c,add:a}=g;
 c('work','仕事','#2f6fe4');c('hosp','通院','#e0483e');c('fam','家族','#f08a1d');c('home','実家','#a8672f');c('les','習いごと','#8a4fd0');c('fri','友だち','#e85a9c');c('shop','買いもの','#1b9e8f');c('pay','手続き・支払い','#68707a');c('out','おでかけ','#4a9e2f');c('me','じぶん時間','#c9a100');c('other','人のカレンダー','#000000','writer');
 a('work','w1',2,'13:00','打ち合わせ');a('hosp','h1',1,'10:00','歯医者');a('fam','f1',1,'18:30','家族で夕食');a('fri','r1',7,'11:00','友だちと<b>ランチ</b>');a('out','o1',2,'','温泉に一泊',{len:2});
 for(let i=0;i<5;i++)a('les','eng_'+i,5+7*i,'19:00','英会話',{ser:'eng'});a('fam','old',-3,'10:00','過去の予定');a('other','x',3,'10:00','他人の予定')};
