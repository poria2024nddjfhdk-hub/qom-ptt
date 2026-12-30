const socket = io({
  transports: ['polling', 'websocket'],
  reconnection: true,
  reconnectionAttempts: 10,
  timeout: 20000
});
const $ = id => document.getElementById(id);

let myId = null;
let isAdmin = false;
let joined = false;
let localStream = null;
let peers = new Map();
let pendingCandidates = new Map();
let held = false;

const rtcConfig = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' }
  ]
};

function msg(text) {
  $('roommsg').textContent = text;
}

function esc(value) {
  return String(value).replace(/[&<>"']/g, c => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  }[c]));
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

  pc.onconnectionstatechange = () => {
    if (['failed', 'closed'].includes(pc.connectionState)) {
      pc.close();
      peers.delete(id);
    }
  };

  return pc;
}

async function drainCandidates(id, pc) {
  const list = pendingCandidates.get(id) || [];
  pendingCandidates.delete(id);

  for (const candidate of list) {
    try {
      await pc.addIceCandidate(candidate);
    } catch (error) {
      console.warn('ICE candidate error:', error);
    }
  }
}

async function offer(id) {
  const pc = makePeer(id);
  const description = await pc.createOffer();

  await pc.setLocalDescription(description);

  socket.emit('rtc-offer', {
    to: id,
    data: description
  });
}

socket.on('peer-joined', async ({ id }) => {
  if (!joined) return;

  try {
    await offer(id);
  } catch (error) {
    console.error('Offer error:', error);
  }
});

socket.on('rtc-offer', async ({ from, data }) => {
  try {
    const pc = makePeer(from);

    await pc.setRemoteDescription(data);
    await drainCandidates(from, pc);

    const answer = await pc.createAnswer();
    await pc.setLocalDescription(answer);

    socket.emit('rtc-answer', {
      to: from,
      data: answer
    });
  } catch (error) {
    console.error('Offer handling error:', error);
  }
});

socket.on('rtc-answer', async ({ from, data }) => {
  const pc = peers.get(from);
  if (!pc) return;

  try {
    await pc.setRemoteDescription(data);
    await drainCandidates(from, pc);
  } catch (error) {
    console.error('Answer error:', error);
  }
});

socket.on('rtc-ice', async ({ from, data }) => {
  const pc = makePeer(from);

  if (pc.remoteDescription) {
    try {
      await pc.addIceCandidate(data);
    } catch (error) {
      console.warn('ICE error:', error);
    }
  } else {
    const list = pendingCandidates.get(from) || [];
    list.push(data);
    pendingCandidates.set(from, list);
  }
});

socket.on('peer-left', ({ id }) => {
  peers.get(id)?.close();
  peers.delete(id);
  pendingCandidates.delete(id);

  document.getElementById('audio-' + id)?.remove();
});

$('join').onclick = () => {
  $('loginmsg').textContent = '';

  socket.emit('join', {
    name: $('name').value,
    code: $('code').value,
    adminCode: $('admin').value
  });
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

    localStream.getAudioTracks().forEach(track => {
      track.enabled = false;
    });

    $('ptt').disabled = false;
    msg('آماده ارتباط هستید.');
  } catch (error) {
    msg('دسترسی میکروفون داده نشد. اجازه میکروفون را فعال کنید.');
  }
});

socket.on('error-message', text => {
  $('loginmsg').textContent = text;
});

socket.on('state', state => {
  $('speaker').textContent = state.speaker || '—';

  $('users').innerHTML = state.users.map(user =>
    `<li>${esc(user.name)}
      ${user.isAdmin ? '(مدیر)' : ''}
      ${user.speaking ? ' 🔊 در حال صحبت' : ''}
      ${user.waiting ? ' ⏳' : ''}
    </li>`
  ).join('');

  $('queue').innerHTML = state.queue
    .map(name => `<li>${esc(name)}</li>`)
    .join('');
});

socket.on('floor-granted', ({ id }) => {
  if (id === myId && held && localStream) {
    localStream.getAudioTracks().forEach(track => {
      track.enabled = true;
    });

    $('ptt').textContent = 'در حال صحبت...';
    msg('نوبت صحبت شماست.');
  }
});

socket.on('floor-released', ({ id }) => {
  if (id === myId && localStream) {
    localStream.getAudioTracks().forEach(track => {
      track.enabled = false;
    });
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

['pointerup', 'pointercancel', 'pointerleave'].forEach(eventName => {
  $('ptt').addEventListener(eventName, stop);
});

$('cut').onclick = () => {
  socket.emit('admin-cut');
};

$('leave').onclick = () => {
  if (localStream) {
    localStream.getTracks().forEach(track => track.stop());
  }

  socket.disconnect();
  location.reload();
};
