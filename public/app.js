
const socket = io();
const $ = id => document.getElementById(id);

let myId = null;
let isAdmin = false;
let joined = false;
let localStream = null;
let peers = new Map();
let held = false;
let pendingCandidates = new Map();
let rtcConfigLoaded = false;

let rtcConfig = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' }
  ]
};

// دریافت تنظیمات TURN از Metered
async function loadRtcConfig() {
  if (rtcConfigLoaded) return;

  const response = await fetch(
    'https://qom-ptt.metered.live/api/v1/turn/credentials?apiKey=YOUR_QOM_PTT_API_KEY'
  );

  if (!response.ok) {
    throw new Error('TURN credentials unavailable');
  }

  const iceServers = await response.json();

  if (!Array.isArray(iceServers) || iceServers.length === 0) {
    throw new Error('Invalid TURN configuration');
  }

  rtcConfig = { iceServers };
  rtcConfigLoaded = true;
}

function msg(t) {
  $('roommsg').textContent = t;
}

async function getMic() {
  if (!localStream) {
    localStream = await navigator.mediaDevices.getUserMedia({
      audio: true,
      video: false
    });
  }
  return localStream;
}

function makePeer(id) {
  if (peers.has(id)) return peers.get(id);

  const pc = new RTCPeerConnection(rtcConfig);
  peers.set(id, pc);

  pc.onicecandidate = e => {
    if (e.candidate) {
      socket.emit('rtc-ice', {
        to: id,
        data: e.candidate
      });
    }
  };

  pc.ontrack = e => {
    let a = document.getElementById('audio-' + id);

    if (!a) {
      a = document.createElement('audio');
      a.id = 'audio-' + id;
      a.autoplay = true;
      a.playsInline = true;
      a.controls = true;
      document.body.appendChild(a);
    }

    a.srcObject = e.streams[0];
    a.play().catch(() => {
      msg('برای شنیدن صدا، دکمه پخش صدا را لمس کنید.');
    });
  };

  pc.onconnectionstatechange = () => {
    if (pc.connectionState === 'failed') {
      msg('ارتباط صوتی برقرار نشد؛ اتصال شبکه را بررسی کنید.');
    }
  };

  return pc;
}

async function addMic(pc) {
  const stream = await getMic();

  for (const track of stream.getAudioTracks()) {
    const exists = pc.getSenders().some(
      sender => sender.track === track
    );

    if (!exists) {
      pc.addTrack(track, stream);
    }
  }
}

async function offer(id) {
  const pc = makePeer(id);

  await addMic(pc);

  const d = await pc.createOffer();
  await pc.setLocalDescription(d);

  socket.emit('rtc-offer', {
    to: id,
    data: d
  });
}

socket.on('peer-joined', async ({ id }) => {
  if (joined) {
    try {
      await offer(id);
    } catch (e) {
      msg('خطا در ایجاد ارتباط صوتی.');
    }
  }
});

socket.on('rtc-offer', async ({ from, data }) => {
  try {
    const pc = makePeer(from);

    await addMic(pc);
    await pc.setRemoteDescription(data);

    const waiting = pendingCandidates.get(from) || [];

    for (const candidate of waiting) {
      await pc.addIceCandidate(candidate);
    }

    pendingCandidates.delete(from);

    const answer = await pc.createAnswer();
    await pc.setLocalDescription(answer);

    socket.emit('rtc-answer', {
      to: from,
      data: answer
    });
  } catch (e) {
    msg('خطا در پاسخ ارتباط صوتی.');
  }
});

socket.on('rtc-answer', async ({ from, data }) => {
  const pc = peers.get(from);

  if (pc) {
    try {
      await pc.setRemoteDescription(data);

      const waiting = pendingCandidates.get(from) || [];

      for (const candidate of waiting) {
        await pc.addIceCandidate(candidate);
      }

      pendingCandidates.delete(from);
    } catch (e) {
      msg('خطا در دریافت پاسخ صوتی.');
    }
  }
});

socket.on('rtc-ice', async ({ from, data }) => {
  const pc = makePeer(from);

  try {
    if (pc.remoteDescription) {
      await pc.addIceCandidate(data);
    } else {
      if (!pendingCandidates.has(from)) {
        pendingCandidates.set(from, []);
      }

      pendingCandidates.get(from).push(data);
    }
  } catch (e) {}
});

socket.on('peer-left', ({ id }) => {
  peers.get(id)?.close();
  peers.delete(id);
  pendingCandidates.delete(id);
  document.getElementById('audio-' + id)?.remove();
});

$('join').onclick = async () => {
  $('join').disabled = true;
  $('loginmsg').textContent = 'در حال آماده‌سازی ارتباط صوتی...';

  try {
    await loadRtcConfig();

    socket.emit('join', {
      name: $('name').value,
      code: $('code').value,
      adminCode: $('admin').value
    });
  } catch (e) {
    $('loginmsg').textContent =
      'دریافت تنظیمات صوتی ناموفق بود. اتصال اینترنت و API Key را بررسی کنید.';
  } finally {
    $('join').disabled = false;
  }
};

socket.on('joined', async ({ id, isAdmin: admin }) => {
  myId = id;
  isAdmin = admin;
  joined = true;

  $('login').classList.add('hidden');
  $('room').classList.remove('hidden');
  $('cut').classList.toggle('hidden', !isAdmin);
  $('status').textContent = 'متصل';

  try {
    await getMic();

    localStream.getAudioTracks().forEach(
      t => t.enabled = false
    );

    $('ptt').disabled = false;

    for (const [pid, pc] of peers) {
      await addMic(pc);
      await offer(pid);
    }
  } catch (e) {
    msg('دسترسی میکروفون فعال نیست.');
  }
});

socket.on('error-message', t => {
  $('loginmsg').textContent = t;
});

socket.on('state', s => {
  $('speaker').textContent = s.speaker || '—';

  $('users').innerHTML = s.users.map(u =>
    `<li>${esc(u.name)} ${u.isAdmin ? '(مدیر)' : ''} ${u.speaking ? '🔊 در حال صحبت' : ''} ${u.waiting ? '⏳' : ''}</li>`
  ).join('');

  $('queue').innerHTML = s.queue.map(n =>
    `<li>${esc(n)}</li>`
  ).join('');
});

socket.on('floor-granted', ({ id }) => {
  if (id === myId && held && localStream) {
    localStream.getAudioTracks().forEach(
      t => t.enabled = true
    );

    msg('نوبت صحبت شماست.');
  }
});

socket.on('floor-released', ({ id }) => {
  if (id === myId && localStream) {
    localStream.getAudioTracks().forEach(
      t => t.enabled = false
    );
  }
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
    localStream.getAudioTracks().forEach(
      t => t.enabled = false
    );
  }

  socket.emit('release-floor');
}

$('ptt').addEventListener('pointerdown', e => {
  e.preventDefault();
  start();
});

['pointerup', 'pointercancel', 'pointerleave'].forEach(ev => {
  $('ptt').addEventListener(ev, stop);
});

$('cut').onclick = () => socket.emit('admin-cut');
$('leave').onclick = () => location.reload();

function esc(s) {
  return String(s).replace(/[&<>"']/g, c => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  }[c]));
}
