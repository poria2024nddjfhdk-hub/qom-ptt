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
let peers = new Map();
let pendingCandidates = new Map();

const rtcConfig = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' }
  ]
};

function msg(text) {
  const el = $('roommsg');
  if (el) el.textContent = text || '';
}

function loginMsg(text) {
  const el = $('loginmsg');
  if (el) el.textContent = text || '';
}

function setStatus(text) {
  const el = $('status');
  if (el) el.textContent = text;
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

function showLogin() {
  $('room')?.classList.add('hidden');
  $('login')?.classList.remove('hidden');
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
        candidate: event.candidate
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
    offer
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
  loginMsg('ارتباط برقرار نشد. دوباره تلاش کنید.');
  console.error('Socket connection error:', error);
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
    msg('اتصال برقرار شد. آماده دریافت نوبت هستید.');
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
      .map(user => `<li>${esc(user.name)}</li>`)
      .join('');
  }

  if ($('speaker')) {
    $('speaker').textContent =
      state.speaker?.name || '—';
  }
});

socket.on('peer-joined', async peer => {
  if (!peer || !peer.id) return;

  if (localStream) {
    try {
      await callPeer(peer.id);
    } catch (error) {
      console.error(error);
    }
  }
});

socket.on('rtc-offer', async data => {
  try {
    const pc = makePeer(data.from);

    await pc.setRemoteDescription(data.offer);

    const answer = await pc.createAnswer();
    await pc.setLocalDescription(answer);

    socket.emit('rtc-answer', {
      to: data.from,
      answer
    });

    const candidates = pendingCandidates.get(data.from) || [];

    for (const candidate of candidates) {
      await pc.addIceCandidate(candidate);
    }

    pendingCandidates.delete(data.from);
  } catch (error) {
    console.error('Offer error:', error);
  }
});

socket.on('rtc-answer', async data => {
  try {
    const pc = peers.get(data.from);
    if (!pc) return;

    await pc.setRemoteDescription(data.answer);
  } catch (error) {
    console.error('Answer error:', error);
  }
});

socket.on('rtc-ice', async data => {
  try {
    const pc = peers.get(data.from);

    if (pc && pc.remoteDescription) {
      await pc.addIceCandidate(data.candidate);
    } else {
      const list = pendingCandidates.get(data.from) || [];
      list.push(data.candidate);
      pendingCandidates.set(data.from, list);
    }
  } catch (error) {
    console.error('ICE error:', error);
  }
});

socket.on('floor-granted', async () => {
  if (!held || !localStream) return;

  localStream.getAudioTracks().forEach(track => {
    track.enabled = true;
  });

  $('ptt').textContent = 'در حال صحبت...';
  msg('نوبت صحبت شماست.');
});

socket.on('floor-released', () => {
  if (localStream) {
    localStream.getAudioTracks().forEach(track => {
      track.enabled = false;
    });
  }

  held = false;
  $('ptt').classList.remove('active');
  $('ptt').textContent = 'برای صحبت نگه دارید';
});

function joinRoom() {
  if (joined) return;

  const name = $('name').value.trim();
  const code = $('code').value.trim();
  const adminCode = $('admin').value.trim();

  if (!name) {
    loginMsg('لطفاً نام کاربری را وارد کنید.');
    return;
  }

  if (!code) {
    loginMsg('لطفاً کد دعوت را وارد کنید.');
    return;
  }

  if (!socket.connected) {
    loginMsg('در حال اتصال به سرور هستیم؛ چند لحظه صبر کنید.');
    socket.connect();
    return;
  }

  loginMsg('در حال ورود...');

  socket.emit('join', {
    name,
    code,
    adminCode
  });
}

$('join').addEventListener('click', event => {
  event.preventDefault();
  joinRoom();
});

$('code').addEventListener('keydown', event => {
  if (event.key === 'Enter') joinRoom();
});

$('name').addEventListener('keydown', event => {
  if (event.key === 'Enter') joinRoom();
});

function start() {
  if (!joined || held) return;

  held = true;

  $('ptt').classList.add('active');
  $('ptt').textContent = 'درخواست نوبت...';

  socket.emit('request-floor');
}

function stop() {
  if (!held) return;

  held = false;

  $('ptt').classList.remove('active');
  $('ptt').textContent = 'برای صحبت نگه دارید';

  if (localStream) {
    localStream.getAudioTracks().forEach(track => {
      track.enabled = false;
    });
  }

  socket.emit('release-floor');
}

$('ptt').addEventListener('pointerdown', event => {
  event.preventDefault();
  start();
});

['pointerup', 'pointercancel', 'pointerleave'].forEach(name => {
  $('ptt').addEventListener(name, stop);
});

$('cut').addEventListener('click', () => {
  if (isAdmin) socket.emit('admin-cut');
});

$('leave').addEventListener('click', () => {
  held = false;
  joined = false;

  if (localStream) {
    localStream.getTracks().forEach(track => track.stop());
    localStream = null;
  }

  peers.forEach(pc => pc.close());
  peers.clear();

  socket.disconnect();
  location.reload();
});

window.addEventListener('beforeunload', () => {
  if (localStream) {
    localStream.getTracks().forEach(track => track.stop());
  }
});
```
