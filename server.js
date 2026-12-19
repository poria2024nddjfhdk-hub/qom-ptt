import express from 'express';
import http from 'http';
import { Server } from 'socket.io';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
const server = http.createServer(app);
const io = new Server(server);
app.use(express.static(path.join(__dirname, 'public')));
const PORT = process.env.PORT || 3000;
const INVITE_CODE = process.env.INVITE_CODE || 'QOM-PTT-2026';
const ADMIN_CODE = process.env.ADMIN_CODE || 'QOM-ADMIN-2026';
const users = new Map();
const queue = [];
let speaker = null;

function snapshot() {
  return {
    users: [...users.values()].map(({id,name,isAdmin}) => ({id,name,isAdmin, speaking: speaker===id, waiting: queue.includes(id)})),
    speaker: speaker ? users.get(speaker)?.name || null : null,
    queue: queue.map(id => users.get(id)?.name).filter(Boolean)
  };
}
function publish(){ io.emit('state', snapshot()); }
function grantNext(){
  if (speaker) return;
  while(queue.length){
    const id=queue.shift();
    if(users.has(id)){ speaker=id; io.emit('floor-granted',{id}); break; }
  }
  publish();
}
function release(id){
  if(speaker===id){ speaker=null; io.emit('floor-released',{id}); grantNext(); }
  else { const i=queue.indexOf(id); if(i>=0) queue.splice(i,1); publish(); }
}
io.on('connection', socket => {
  socket.on('join', ({name,code,adminCode}) => {
    name=String(name||'').trim().slice(0,24);
    if(!name) return socket.emit('error-message','نام کاربری را وارد کنید.');
    if(code!==INVITE_CODE) return socket.emit('error-message','کد ورود اشتباه است.');
    const isAdmin=adminCode===ADMIN_CODE;
    users.set(socket.id,{id:socket.id,name,isAdmin});
    socket.emit('joined',{id:socket.id,isAdmin});
    socket.broadcast.emit('peer-joined',{id:socket.id,name});
    publish();
  });
  socket.on('request-floor',()=>{
    if(!users.has(socket.id)) return;
    if(speaker===socket.id) return;
    if(!queue.includes(socket.id)) queue.push(socket.id);
    if(!speaker) grantNext(); else publish();
  });
  socket.on('release-floor',()=>release(socket.id));
  socket.on('admin-cut',()=>{
    if(!users.get(socket.id)?.isAdmin) return;
    if(speaker){ const old=speaker; speaker=null; io.emit('floor-released',{id:old}); }
    queue.unshift(socket.id); grantNext();
  });
  // WebRTC signaling is relayed only between joined users.
  for(const event of ['rtc-offer','rtc-answer','rtc-ice']) socket.on(event, payload=>{
    if(!users.has(socket.id) || !payload?.to || !users.has(payload.to)) return;
    io.to(payload.to).emit(event,{from:socket.id,data:payload.data});
  });
  socket.on('disconnect',()=>{
    users.delete(socket.id);
    const i=queue.indexOf(socket.id); if(i>=0) queue.splice(i,1);
    if(speaker===socket.id){ speaker=null; grantNext(); }
    socket.broadcast.emit('peer-left',{id:socket.id});
    publish();
  });
});
server.listen(PORT,'0.0.0.0',()=>console.log(`QOM PTT running on http://localhost:${PORT}`));
