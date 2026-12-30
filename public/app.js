```javascript
'use strict';

const $ = id => document.getElementById(id);

const socket = io({
  transports: ['polling', 'websocket'],
  reconnection: true,
  reconnectionAttempts: Infinity,
  reconnectionDelay: 1000,
  timeout: 20000
});

let myId = null;
let isAdmin = false;
let joined = false;
let held = false;
let localStream = null;
const peers = new Map();
const pendingCandidates = new Map();

const rtcConfig = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' }
  ]
};

function msg(text) {
  if ($('roommsg')) $('roommsg').textContent = text || '';
}

function loginMsg(text) {
  if ($('loginmsg')) $('loginmsg').textContent = text || '';
}

function setStatus(text) {
  if ($('status')) $('status').textContent = text;
}

function esc(value) {
  return String(value).replace(/[&<>"']/g, c => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  })[c]);
}

function showRoom() {
  $('login')?.classList.add('hidden');
  $('room')?.classList.remove('hidden');
}

async function getMic() {
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new Error('مرورگر اجازه دسترسی به میکروفون را نمی‌دهد.');
  }

  if (!localStream) {
    localStream = await navigator.mediaDevices.getUserMedia({
      audio: true,
      video: false
    });
    localStream.getAudioTracks().forEach(track => {
      track.enabled = false;
    });
  }

  return localStream;
}

function makePeer(id) {
  if (peers.has(id)) return peers.get(id);

  const pc = new RTCPeerConnection(rtcConfig);
  peers.set(id, pc);

  if (localStream) {
    localStream.getTracks().forEach(track => {
      pc.addTrack(track, localStream);
    });
  }

  pc.onicecandidate = event => {
    if (event.candidate) {
      socket.emit('rtc-ice', {
        to: id,
        data: event.candidate
      });
    }
  };

  pc.ontrack = event => {
    let audio = document.getElementById('audio-' + id);

    if (!audio) {
      audio = document.createElement('audio');
      audio.id = 'audio-' + id;
      audio.autoplay = true;
      audio.playsInline = true;
      document.body.appendChild(audio);
    }

    audio.srcObject = event.streams[0];
    audio.play().catch(() => {
      msg('برای شنیدن صدا، یک بار صفحه را لمس کنید.');
    });
  };

  return pc;
}

async function callPeer(id) {
  if (!localStream || id === myId) return;

  const pc = makePeer(id);
  if (pc.signalingState !== 'stable') return;

  const offer = await pc.createOffer();
  await pc.setLocalDescription(offer);

  socket.emit('rtc-offer', {
    to: id,
    data: offer
  });
}

socket.on('connect', () => {
  setStatus('اتصال به سرور برقرار شد');
  loginMsg('');
});

socket.on('disconnect', () => {
  setStatus('ارتباط قطع شد؛ تلاش برای اتصال مجدد...');
});

socket.on('connect_error', error => {
  setStatus('خطا در اتصال به سرور');
  loginMsg('اتصال برقرار نشد. دوباره تلاش کنید.');
  console.error(error);
});

socket.on('error-message', text => {
  loginMsg(text);
  msg(text);
});

socket.on('joined', async data => {
  myId = data.id;
  isAdmin = !!data.isAdmin;
  joined = true;

  showRoom();
  $('cut')?.classList.toggle('hidden', !isAdmin);
  setStatus('وارد سامانه شدید');

  try {
    await getMic();
    $('ptt').disabled = false;
    msg('میکروفون آماده است. برای صحبت دکمه را نگه دارید.');
  } catch (error) {
    msg(error.message || 'دسترسی به میکروفون ممکن نیست.');
  }
});

socket.on('state', state => {
  if (!state) return;

  if ($('users')) {
    $('users').innerHTML = (state.users || [])
      .map(user => `<li>${esc(user.name)}</li>`)
      .join('');
  }

  if ($('queue')) {
    $('queue').innerHTML = (state.queue || [])
      .map(name => `<li>${esc(name)}</li>`)
      .join('');
  }

  if ($('speaker')) {
    $('speaker').textContent = state.speaker || '—';
  }
});

socket.on('peer-joined', async peer => {
  if (!peer?.id || !localStream) return;

  try {
    await callPeer(peer.id);
  } catch (error) {
    console.error('Call peer error:', error);
  }
});

socket.on('peer-left', peer => {
  if (!peer?.id) return;

  peers.get(peer.id)?.close();
  peers.delete(peer.id);

  document.getElementById('audio-' + peer.id)?.remove();
  pendingCandidates.delete(peer.id);
});

socket.on('rtc-offer', async message => {
  try {
    const pc = makePeer(message.from);
    await pc.setRemoteDescription(message.data);

    const answer = await pc.createAnswer();
    await pc.setLocalDescription(answer);

    socket.emit('rtc-answer', {
      to: message.from,
      data: answer
    });

    const candidates = pendingCandidates.get(message.from) || [];
    for (const candidate of candidates) {
      await pc.addIceCandidate(candidate);
    }
    pendingCandidates.delete(message.from);
  } catch (error) {
    console.error('Offer error:', error);
  }
});

socket.on('rtc-answer', async message => {
  try {
    const pc = peers.get(message.from);
    if (!pc) return;

    await pc.setRemoteDescription(message.data);

    const candidates = pendingCandidates.get(message.from) || [];
    for (const candidate of candidates) {
      await pc.addIceCandidate(candidate);
    }
    pendingCandidates.delete(message.from);
  } catch (error) {
    console.error('Answer error:', error);
  }
});

socket.on('rtc-ice', async message => {
  try {
    const pc = peers.get(message.from);

    if (pc?.remoteDescription) {
      await pc.addIceCandidate(message.data);
    } else {
      const list = pendingCandidates.get(message
