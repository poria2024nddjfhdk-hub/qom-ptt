const socket=io();
const $=id=>document.getElementById(id);
let myId=null,isAdmin=false,joined=false,localStream=null,peers=new Map(),held=false;
const rtcConfig={iceServers:[{urls:'stun:stun.l.google.com:19302'}]};
function msg(t){$('roommsg').textContent=t}
async function getMic(){if(!localStream) localStream=await navigator.mediaDevices.getUserMedia({audio:true,video:false});return localStream}
function makePeer(id){if(peers.has(id))return peers.get(id);const pc=new RTCPeerConnection(rtcConfig);peers.set(id,pc);if(localStream) localStream.getTracks().forEach(t=>pc.addTrack(t,localStream));pc.onicecandidate=e=>{if(e.candidate)socket.emit('rtc-ice',{to:id,data:e.candidate})};pc.ontrack=e=>{let a=document.getElementById('audio-'+id);if(!a){a=document.createElement('audio');a.id='audio-'+id;a.autoplay=true;document.body.appendChild(a)}a.srcObject=e.streams[0]};pc.onconnectionstatechange=()=>{if(['failed','closed','disconnected'].includes(pc.connectionState)){pc.close();peers.delete(id)}};return pc}
async function offer(id){const pc=makePeer(id);const d=await pc.createOffer();await pc.setLocalDescription(d);socket.emit('rtc-offer',{to:id,data:d})}
socket.on('peer-joined',async ({id})=>{if(joined)await offer(id)});
socket.on('rtc-offer',async ({from,data})=>{const pc=makePeer(from);await pc.setRemoteDescription(data);const a=await pc.createAnswer();await pc.setLocalDescription(a);socket.emit('rtc-answer',{to:from,data:a})});
socket.on('rtc-answer',async({from,data})=>{const pc=peers.get(from);if(pc)await pc.setRemoteDescription(data)});
socket.on('rtc-ice',async({from,data})=>{const pc=makePeer(from);try{await pc.addIceCandidate(data)}catch{}});
socket.on('peer-left',({id})=>{peers.get(id)?.close();peers.delete(id);document.getElementById('audio-'+id)?.remove()});
$('join').onclick=()=>{socket.emit('join',{name:$('name').value,code:$('code').value,adminCode:$('admin').value})};
socket.on('joined',async({id,isAdmin:admin})=>{myId=id;isAdmin=admin;joined=true;$('login').classList.add('hidden');$('room').classList.remove('hidden');$('cut').classList.toggle('hidden',!isAdmin);$('status').textContent='متصل';try{await getMic();localStream.getAudioTracks().forEach(t=>t.enabled=false);$('ptt').disabled=false;for(const [pid] of peers)await offer(pid)}catch(e){msg('دسترسی میکروفون داده نشد. اجازه میکروفون را در مرورگر فعال کنید.')}});
socket.on('error-message',t=>$('loginmsg').textContent=t);
socket.on('state',s=>{ $('speaker').textContent=s.speaker||'—';$('users').innerHTML=s.users.map(u=>`<li>${esc(u.name)} ${u.isAdmin?'(مدیر)':''} ${u.speaking?'🔊 در حال صحبت':''} ${u.waiting?'⏳':''}</li>`).join('');$('queue').innerHTML=s.queue.map(n=>`<li>${esc(n)}</li>`).join('') });
socket.on('floor-granted',async({id})=>{if(id===myId&&held&&localStream){localStream.getAudioTracks().forEach(t=>t.enabled=true);msg('نوبت صحبت شماست.')}});
socket.on('floor-released',({id})=>{if(id===myId&&localStream)localStream.getAudioTracks().forEach(t=>t.enabled=false)});
function start(){if(!joined||held)return;held=true;$('ptt').classList.add('active');$('ptt').textContent='درخواست نوبت...';socket.emit('request-floor')}
function stop(){if(!held)return;held=false;$('ptt').classList.remove('active');$('ptt').textContent='برای صحبت نگه دارید';if(localStream)localStream.getAudioTracks().forEach(t=>t.enabled=false);socket.emit('release-floor')}
$('ptt').addEventListener('pointerdown',e=>{e.preventDefault();start()});['pointerup','pointercancel','pointerleave'].forEach(ev=>$('ptt').addEventListener(ev,stop));$('cut').onclick=()=>socket.emit('admin-cut');$('leave').onclick=()=>location.reload();
function esc(s){return String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))}
