const socket = io();

const ARENA_W = 1200;
const ARENA_H = 700;
const SHIP_SIZE = 28;

let myPlayerNum = null;
let myRoomId = null;
let gameRunning = false;
let localState = { players: [], projectiles: [], powerups: [] };
let keys = {};
let isMobile = false;
let touchInput = { up: false, down: false, left: false, right: false, shoot: false, shield: false, angle: 0 };
let joystickData = { active: false, dx: 0, dy: 0 };
let stars = [];
let explosions = [];
let hitMarkers = [];
let collectedEffects = [];
let lastGameState = null;

const canvas = document.getElementById('gameCanvas');
const ctx = canvas.getContext('2d');

function initStars() {
  stars = [];
  for (let i = 0; i < 200; i++) {
    stars.push({
      x: Math.random() * ARENA_W,
      y: Math.random() * ARENA_H,
      size: Math.random() * 2 + 0.5,
      speed: Math.random() * 0.3 + 0.1,
      brightness: Math.random()
    });
  }
}

function detectMobile() {
  isMobile = ('ontouchstart' in window) || (navigator.maxTouchPoints > 0);
  if (isMobile) {
    document.getElementById('mobileControls').classList.remove('hidden');
  }
}

function resizeCanvas() {
  const maxW = window.innerWidth - 20;
  const maxH = window.innerHeight - 20;
  const ratio = ARENA_W / ARENA_H;
  let w, h;
  if (maxW / maxH > ratio) {
    h = maxH;
    w = h * ratio;
  } else {
    w = maxW;
    h = w / ratio;
  }
  canvas.width = ARENA_W;
  canvas.height = ARENA_H;
  canvas.style.width = w + 'px';
  canvas.style.height = h + 'px';
}

// LOBBY
document.getElementById('btnCreate').addEventListener('click', () => {
  socket.emit('create-room', (roomId) => {
    myRoomId = roomId;
    document.getElementById('displayCode').textContent = roomId;
    document.getElementById('waiting').classList.remove('hidden');
    document.getElementById('btnCreate').disabled = true;
  });
});

document.getElementById('btnJoin').addEventListener('click', () => {
  const code = document.getElementById('roomCode').value.trim().toUpperCase();
  if (!code) return;
  const name = document.getElementById('playerName').value.trim() || 'Player';
  socket.emit('join-room', code, (result) => {
    if (result.error) {
      showLobbyError(result.error);
      return;
    }
    myPlayerNum = result.playerNum;
    myRoomId = result.roomId;
    startGame();
  });
});

document.getElementById('btnCopyCode').addEventListener('click', () => {
  navigator.clipboard.writeText(myRoomId).catch(() => {});
});

function showLobbyError(msg) {
  const el = document.getElementById('errorMsg');
  el.textContent = msg;
  el.classList.remove('hidden');
  setTimeout(() => el.classList.add('hidden'), 3000);
}

// GAME START
function startGame() {
  document.getElementById('lobby').classList.add('hidden');
  document.getElementById('gameContainer').classList.remove('hidden');
  detectMobile();
  resizeCanvas();
  initStars();
  gameRunning = true;
  requestAnimationFrame(gameLoop);
  setInterval(() => socket.emit('game-tick'), 1000 / 30);
  socket.emit('request-state', (state) => {
    if (state) {
      localState.players = state.players;
      localState.powerups = state.powerups;
      localState.projectiles = [];
    }
  });
}

// SOCKET EVENTS
socket.on('game-start', (data) => {
  localState.players = data.players;
  localState.powerups = data.powerups;
  if (myPlayerNum === null) {
    const me = data.players.find(p => p.id === socket.id);
    if (me) myPlayerNum = me.num;
  }
  updateHUD();
});

socket.on('player-hit', (data) => {
  const p = localState.players.find(pl => pl.id === data.playerId);
  if (p) p.hp = data.hp;
  hitMarkers.push({ x: data.x, y: data.y, text: '-' + data.damage, life: 40, color: '#ff4444' });
  addExplosion(data.x, data.y, 10, '#ff6600');
  updateHUD();
});

socket.on('player-destroyed', (data) => {
  addExplosion(data.x, data.y, 40, '#ff3366');
  addExplosion(data.x, data.y, 25, '#ffaa00');
  const p = localState.players.find(pl => pl.id === data.playerId);
  if (p) p.alive = false;

  if (data.playerId === socket.id) {
    showOverlay('تم تدمير سفينتك!', `اللاعب الآخر قتلتك (${data.kills} قتلة)`, true);
  } else if (data.killerId === socket.id) {
    hitMarkers.push({ x: data.x, y: data.y - 30, text: 'KILL!', life: 60, color: '#00ff88' });
  }
  updateHUD();
});

socket.on('player-respawned', (data) => {
  const idx = localState.players.findIndex(p => p.id === data.playerId);
  if (idx >= 0) localState.players[idx] = data.player;
  else localState.players.push(data.player);
  hideOverlay();
  updateHUD();
});

socket.on('player-left', (data) => {
  localState.players = localState.players.filter(p => p.id !== data.playerId);
  showOverlay('اللاعب غادر!', 'انتظر لاعب جديد أو عد للقائمة', false);
});

socket.on('powerup-collected', (data) => {
  localState.powerups = data.powerups;
  const p = localState.players.find(pl => pl.id === data.playerId);
  if (p) {
    collectedEffects.push({ x: p.x, y: p.y - 30, text: getPowerupLabel(data.type), life: 50 });
  }
});

socket.on('powerup-spawned', (data) => {
  localState.powerups = data.powerups;
});

// RENDERING
function drawStars() {
  for (const s of stars) {
    s.y += s.speed;
    if (s.y > ARENA_H) { s.y = 0; s.x = Math.random() * ARENA_W; }
    s.brightness += (Math.random() - 0.5) * 0.05;
    s.brightness = Math.max(0.3, Math.min(1, s.brightness));
    ctx.fillStyle = `rgba(255,255,255,${s.brightness})`;
    ctx.beginPath();
    ctx.arc(s.x, s.y, s.size, 0, Math.PI * 2);
    ctx.fill();
  }
}

function drawShip(p) {
  if (!p.alive) return;
  ctx.save();
  ctx.translate(p.x, p.y);
  ctx.rotate(p.angle);

  const isMe = p.id === socket.id;
  const baseColor = p.num === 1 ? '#00d4ff' : '#ff6b6b';
  const accentColor = p.num === 1 ? '#0088cc' : '#cc3344';

  if (p.shield) {
    ctx.beginPath();
    ctx.arc(0, 0, SHIP_SIZE + 10, 0, Math.PI * 2);
    ctx.strokeStyle = `rgba(0, 150, 255, ${0.5 + Math.sin(Date.now() * 0.01) * 0.3})`;
    ctx.lineWidth = 3;
    ctx.stroke();
    ctx.fillStyle = `rgba(0, 150, 255, 0.1)`;
    ctx.fill();
  }

  if (p.speedBoost) {
    ctx.beginPath();
    ctx.arc(0, 0, SHIP_SIZE + 5, 0, Math.PI * 2);
    ctx.strokeStyle = `rgba(255, 220, 0, ${0.3 + Math.sin(Date.now() * 0.02) * 0.2})`;
    ctx.lineWidth = 2;
    ctx.stroke();
  }

  ctx.fillStyle = accentColor;
  ctx.beginPath();
  ctx.moveTo(SHIP_SIZE, 0);
  ctx.lineTo(-SHIP_SIZE * 0.6, -SHIP_SIZE * 0.7);
  ctx.lineTo(-SHIP_SIZE * 0.3, 0);
  ctx.lineTo(-SHIP_SIZE * 0.6, SHIP_SIZE * 0.7);
  ctx.closePath();
  ctx.fill();

  ctx.fillStyle = baseColor;
  ctx.beginPath();
  ctx.moveTo(SHIP_SIZE, 0);
  ctx.lineTo(-SHIP_SIZE * 0.4, -SHIP_SIZE * 0.5);
  ctx.lineTo(-SHIP_SIZE * 0.15, 0);
  ctx.lineTo(-SHIP_SIZE * 0.4, SHIP_SIZE * 0.5);
  ctx.closePath();
  ctx.fill();

  ctx.fillStyle = '#fff';
  ctx.beginPath();
  ctx.arc(SHIP_SIZE * 0.2, 0, 3, 0, Math.PI * 2);
  ctx.fill();

  const flicker = Math.random() * 0.4 + 0.6;
  ctx.fillStyle = `rgba(255, 150, 50, ${flicker})`;
  ctx.beginPath();
  ctx.moveTo(-SHIP_SIZE * 0.3, -4);
  ctx.lineTo(-SHIP_SIZE * 0.8 - Math.random() * 10, 0);
  ctx.lineTo(-SHIP_SIZE * 0.3, 4);
  ctx.closePath();
  ctx.fill();

  if (isMe) {
    ctx.fillStyle = `rgba(255,255,255,0.6)`;
    ctx.font = '10px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('YOU', 0, -SHIP_SIZE - 8);
  }

  ctx.restore();

  ctx.save();
  ctx.fillStyle = baseColor;
  ctx.font = 'bold 11px sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(p.name || `P${p.num}`, p.x, p.y + SHIP_SIZE + 16);

  const hpWidth = 40;
  const hpHeight = 4;
  const hpX = p.x - hpWidth / 2;
  const hpY = p.y + SHIP_SIZE + 22;
  ctx.fillStyle = 'rgba(255,255,255,0.15)';
  ctx.fillRect(hpX, hpY, hpWidth, hpHeight);
  const hpPercent = Math.max(0, p.hp / p.maxHp);
  const hpColor = hpPercent > 0.5 ? '#00ff88' : hpPercent > 0.25 ? '#ffaa00' : '#ff3333';
  ctx.fillStyle = hpColor;
  ctx.fillRect(hpX, hpY, hpWidth * hpPercent, hpHeight);
  ctx.restore();
}

function drawProjectiles() {
  for (const proj of localState.projectiles) {
    if (proj.isBomb) {
      const alpha = proj.life / 30;
      ctx.save();
      ctx.translate(proj.x, proj.y);
      ctx.beginPath();
      ctx.arc(0, 0, proj.bombRadius, 0, Math.PI * 2);
      ctx.strokeStyle = `rgba(255, 100, 50, ${alpha * 0.5})`;
      ctx.lineWidth = 3;
      ctx.stroke();
      ctx.fillStyle = `rgba(255, 50, 0, ${alpha * 0.15})`;
      ctx.fill();

      ctx.beginPath();
      ctx.arc(0, 0, 6, 0, Math.PI * 2);
      ctx.fillStyle = `rgba(255, 200, 0, ${alpha})`;
      ctx.fill();
      ctx.restore();
    } else {
      ctx.save();
      const color = proj.ownerNum === 1 ? '#00d4ff' : '#ff6b6b';
      const angle = Math.atan2(proj.vy, proj.vx);
      ctx.translate(proj.x, proj.y);
      ctx.rotate(angle);

      ctx.fillStyle = color;
      ctx.shadowColor = color;
      ctx.shadowBlur = 10;
      ctx.fillRect(-8, -2, 16, 4);

      ctx.fillStyle = '#fff';
      ctx.fillRect(-4, -1, 8, 2);
      ctx.shadowBlur = 0;
      ctx.restore();
    }
  }
}

function drawPowerups() {
  const bobY = Math.sin(Date.now() * 0.003) * 4;
  for (const pu of localState.powerups) {
    ctx.save();
    ctx.translate(pu.x, pu.y + bobY);

    ctx.beginPath();
    ctx.arc(0, 0, 14, 0, Math.PI * 2);
    const colors = { health: '#00ff88', speed: '#ffdd00', shield: '#00aaff', damage: '#ff4444' };
    const bgColors = { health: 'rgba(0,255,136,0.15)', speed: 'rgba(255,221,0,0.15)', shield: 'rgba(0,170,255,0.15)', damage: 'rgba(255,68,68,0.15)' };
    ctx.fillStyle = bgColors[pu.type] || 'rgba(255,255,255,0.15)';
    ctx.fill();
    ctx.strokeStyle = colors[pu.type] || '#fff';
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.fillStyle = colors[pu.type] || '#fff';
    ctx.font = '14px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const icons = { health: '+', speed: '»', shield: '◆', damage: '!' };
    ctx.fillText(icons[pu.type] || '?', 0, 0);

    ctx.restore();
  }
}

function drawExplosions() {
  for (let i = explosions.length - 1; i >= 0; i--) {
    const e = explosions[i];
    e.life--;
    e.radius += e.speed;
    const alpha = e.life / e.maxLife;
    if (e.life <= 0) { explosions.splice(i, 1); continue; }

    ctx.save();
    ctx.beginPath();
    ctx.arc(e.x, e.y, e.radius, 0, Math.PI * 2);
    ctx.fillStyle = e.color.replace('1)', alpha * 0.3 + ')');
    ctx.fill();
    ctx.strokeStyle = e.color.replace('1)', alpha + ')');
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.restore();
  }
}

function drawHitMarkers() {
  for (let i = hitMarkers.length - 1; i >= 0; i--) {
    const h = hitMarkers[i];
    h.life--;
    h.y -= 1;
    if (h.life <= 0) { hitMarkers.splice(i, 1); continue; }

    ctx.save();
    ctx.globalAlpha = h.life / 60;
    ctx.fillStyle = h.color;
    ctx.font = 'bold 16px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(h.text, h.x, h.y);
    ctx.restore();
  }
}

function drawCollectedEffects() {
  for (let i = collectedEffects.length - 1; i >= 0; i--) {
    const c = collectedEffects[i];
    c.life--;
    c.y -= 1.5;
    if (c.life <= 0) { collectedEffects.splice(i, 1); continue; }

    ctx.save();
    ctx.globalAlpha = c.life / 50;
    ctx.fillStyle = '#00ff88';
    ctx.font = 'bold 14px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(c.text, c.x, c.y);
    ctx.restore();
  }
}

function drawBorder() {
  ctx.strokeStyle = 'rgba(255,255,255,0.08)';
  ctx.lineWidth = 2;
  ctx.strokeRect(1, 1, ARENA_W - 2, ARENA_H - 2);
}

function addExplosion(x, y, size, color) {
  explosions.push({
    x, y, radius: 0, speed: size / 15, life: 20, maxLife: 20, color: color + '1'
  });
}

function getPowerupLabel(type) {
  const labels = { health: '+25 HP', speed: 'Speed Up!', shield: 'Shield!', damage: 'Fire!' };
  return labels[type] || '!';
}

// HUD
function updateHUD() {
  for (const p of localState.players) {
    if (p.num === 1) {
      document.getElementById('p1hp').style.width = Math.max(0, (p.hp / p.maxHp) * 100) + '%';
      document.getElementById('p1hpText').textContent = Math.max(0, p.hp);
      document.querySelector('.p1-name').textContent = p.name || 'Player 1';
    } else {
      document.getElementById('p2hp').style.width = Math.max(0, (p.hp / p.maxHp) * 100) + '%';
      document.getElementById('p2hpText').textContent = Math.max(0, p.hp);
      document.querySelector('.p2-name').textContent = p.name || 'Player 2';
    }
  }
}

function updateCooldowns() {
  const me = localState.players.find(p => p.id === socket.id);
  if (!me) return;
  const shieldPct = me.shieldCooldown > 0 ? (me.shieldCooldown / 30) * 100 : 0;
  const bombPct = me.bombCooldown > 0 ? (me.bombCooldown / 300) * 100 : 0;
  document.getElementById('cdShieldOverlay').style.height = shieldPct + '%';
  document.getElementById('cdBombOverlay').style.height = bombPct + '%';

  const speedPct = me.speedBoost ? (me.speedBoostTimer / 300) * 100 : 0;
  document.getElementById('cdSpeedOverlay').style.height = speedPct + '%';
}

function showOverlay(title, text, showRespawn) {
  document.getElementById('overlayTitle').textContent = title;
  document.getElementById('overlayText').textContent = text;
  document.getElementById('btnRespawn').classList.toggle('hidden', !showRespawn);
  document.getElementById('gameOverlay').classList.remove('hidden');
}

function hideOverlay() {
  document.getElementById('gameOverlay').classList.add('hidden');
}

document.getElementById('btnRespawn').addEventListener('click', () => {
  socket.emit('respawn');
});

document.getElementById('btnBackToLobby').addEventListener('click', () => {
  window.location.reload();
});

// INPUT - KEYBOARD
document.addEventListener('keydown', (e) => {
  keys[e.key.toLowerCase()] = true;
  if (e.key === ' ') e.preventDefault();
});

document.addEventListener('keyup', (e) => {
  keys[e.key.toLowerCase()] = false;
});

function getKeyInput() {
  const me = localState.players.find(p => p.id === socket.id);
  if (!me || !me.alive) return null;

  let angle = me.angle;
  if (myPlayerNum === 1) {
    const dx = (keys['d'] ? 1 : 0) - (keys['a'] ? 1 : 0);
    const dy = (keys['s'] ? 1 : 0) - (keys['w'] ? 1 : 0);
    if (dx !== 0 || dy !== 0) angle = Math.atan2(dy, dx);
  } else {
    const dx = (keys['arrowright'] ? 1 : 0) - (keys['arrowleft'] ? 1 : 0);
    const dy = (keys['arrowdown'] ? 1 : 0) - (keys['arrowup'] ? 1 : 0);
    if (dx !== 0 || dy !== 0) angle = Math.atan2(dy, dx);
  }

  if (isMobile && joystickData.active) {
    if (joystickData.dx !== 0 || joystickData.dy !== 0) {
      angle = Math.atan2(joystickData.dy, joystickData.dx);
    }
  }

  let up, down, left, right, shoot, shield;
  if (isMobile) {
    up = touchInput.up || joystickData.dy < -0.2;
    down = touchInput.down || joystickData.dy > 0.2;
    left = touchInput.left || joystickData.dx < -0.2;
    right = touchInput.right || joystickData.dx > 0.2;
    shoot = touchInput.shoot;
    shield = touchInput.shield;
  } else {
    if (myPlayerNum === 1) {
      up = keys['w'];
      down = keys['s'];
      left = keys['a'];
      right = keys['d'];
    } else {
      up = keys['arrowup'];
      down = keys['arrowdown'];
      left = keys['arrowleft'];
      right = keys['arrowright'];
    }
    shoot = keys[' '];
    shield = keys['shift'];
  }

  return {
    up: !!up, down: !!down, left: !!left, right: !!right,
    shoot: !!shoot, shield: !!shield, angle,
    bomb: keys['q'] || touchInput.bomb,
    speed: keys['e'] || touchInput.speed
  };
}

// MOBILE JOYSTICK
function setupMobileControls() {
  if (!isMobile) return;

  const zone = document.getElementById('joystickZone');
  const base = document.getElementById('joystickBase');
  const stick = document.getElementById('joystickStick');
  const maxDist = 35;

  zone.addEventListener('touchstart', handleTouchStart, { passive: false });
  zone.addEventListener('touchmove', handleTouchMove, { passive: false });
  zone.addEventListener('touchend', handleTouchEnd, { passive: false });

  function handleTouchStart(e) {
    e.preventDefault();
    joystickData.active = true;
    handleTouchMove(e);
  }

  function handleTouchMove(e) {
    e.preventDefault();
    const rect = base.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const touch = e.touches[0];
    let dx = touch.clientX - cx;
    let dy = touch.clientY - cy;
    const dist = Math.sqrt(dx * dx + dy * dy);

    if (dist > maxDist) {
      dx = (dx / dist) * maxDist;
      dy = (dy / dist) * maxDist;
    }

    stick.style.transform = `translate(${dx}px, ${dy}px)`;
    joystickData.dx = dx / maxDist;
    joystickData.dy = dy / maxDist;
  }

  function handleTouchEnd(e) {
    e.preventDefault();
    joystickData.active = false;
    joystickData.dx = 0;
    joystickData.dy = 0;
    stick.style.transform = 'translate(0, 0)';
  }

  const btnShoot = document.getElementById('btnShoot');
  const btnShield = document.getElementById('btnMobileShield');
  const btnBomb = document.getElementById('btnMobileBomb');
  const btnSpeed = document.getElementById('btnMobileSpeed');

  btnShoot.addEventListener('touchstart', (e) => { e.preventDefault(); touchInput.shoot = true; });
  btnShoot.addEventListener('touchend', (e) => { e.preventDefault(); touchInput.shoot = false; });

  btnShield.addEventListener('touchstart', (e) => { e.preventDefault(); touchInput.shield = true; });
  btnShield.addEventListener('touchend', (e) => { e.preventDefault(); touchInput.shield = false; });

  btnBomb.addEventListener('touchstart', (e) => { e.preventDefault(); touchInput.bomb = true; setTimeout(() => touchInput.bomb = false, 100); });
  btnSpeed.addEventListener('touchstart', (e) => { e.preventDefault(); touchInput.speed = true; setTimeout(() => touchInput.speed = false, 100); });

  canvas.addEventListener('touchmove', (e) => {
    e.preventDefault();
    if (!localState.players.length) return;
    const me = localState.players.find(p => p.id === socket.id);
    if (!me) return;

    const rect = canvas.getBoundingClientRect();
    const scaleX = ARENA_W / rect.width;
    const scaleY = ARENA_H / rect.height;
    const touch = e.touches[0];
    const tx = (touch.clientX - rect.left) * scaleX;
    const ty = (touch.clientY - rect.top) * scaleY;
    touchInput.angle = Math.atan2(ty - me.y, tx - me.x);
  }, { passive: false });

  canvas.addEventListener('touchstart', (e) => {
    if (!localState.players.length) return;
    const me = localState.players.find(p => p.id === socket.id);
    if (!me) return;

    const rect = canvas.getBoundingClientRect();
    const scaleX = ARENA_W / rect.width;
    const scaleY = ARENA_H / rect.height;
    const touch = e.touches[0];
    const tx = (touch.clientX - rect.left) * scaleX;
    const ty = (touch.clientY - rect.top) * scaleY;
    touchInput.angle = Math.atan2(ty - me.y, tx - me.x);
  }, { passive: true });
}

// GAME LOOP
function gameLoop() {
  if (!gameRunning) return;

  ctx.clearRect(0, 0, ARENA_W, ARENA_H);

  ctx.fillStyle = '#050510';
  ctx.fillRect(0, 0, ARENA_W, ARENA_H);

  drawStars();
  drawBorder();
  drawPowerups();

  for (const p of localState.players) {
    drawShip(p);
  }

  drawProjectiles();
  drawExplosions();
  drawHitMarkers();
  drawCollectedEffects();

  const input = getKeyInput();
  if (input) {
    socket.emit('player-input', input);
  }

  updateCooldowns();

  socket.emit('request-state', (state) => {
    if (state) {
      localState.players = state.players;
      localState.powerups = state.powerups;

      const serverProjectiles = state.projectiles || [];
      if (serverProjectiles.length > localState.projectiles.length) {
        localState.projectiles = serverProjectiles;
      }

      for (const sp of serverProjectiles) {
        const exists = localState.projectiles.find(lp => lp.x === sp.x && lp.y === sp.y);
        if (!exists) localState.projectiles.push(sp);
      }

      for (let i = localState.projectiles.length - 1; i >= 0; i--) {
        const lp = localState.projectiles[i];
        if (!serverProjectiles.find(sp => sp.x === lp.x && sp.y === lp.y)) {
          localState.projectiles.splice(i, 1);
        }
      }

      updateHUD();
    }
  });

  requestAnimationFrame(gameLoop);
}

// INIT
window.addEventListener('resize', resizeCanvas);
setupMobileControls();
