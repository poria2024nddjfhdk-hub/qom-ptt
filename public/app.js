let rtcConfigLoaded = false;

let rtcConfig = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' }
  ]
};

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
