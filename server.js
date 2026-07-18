const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const path = require('path');

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: '*' }
});

app.use(express.static(path.join(__dirname, 'public')));

const rooms = {};
const players = {};

const ARENA_W = 1200;
const ARENA_H = 700;
const PLAYER_SPEED = 5;
const BULLET_SPEED = 10;
const SHIP_SIZE = 30;

function createRoom(roomId) {
  return {
    id: roomId,
    players: [],
    started: false,
    projectiles: [],
    powerups: [],
    explosions: []
  };
}

function spawnPowerup(room) {
  if (room.powerups.length < 3) {
    const types = ['health', 'speed', 'shield', 'damage'];
    room.powerups.push({
      x: Math.random() * (ARENA_W - 60) + 30,
      y: Math.random() * (ARENA_H - 60) + 30,
      type: types[Math.floor(Math.random() * types.length)],
      id: Date.now() + Math.random()
    });
  }
}

io.on('connection', (socket) => {
  console.log('Player connected:', socket.id);

  socket.on('create-room', (cb) => {
    const roomId = Math.random().toString(36).substring(2, 8).toUpperCase();
    rooms[roomId] = createRoom(roomId);
    cb(roomId);
  });

  socket.on('join-room', (roomId, cb) => {
    const room = rooms[roomId];
    if (!room) return cb({ error: 'الغرفة غير موجودة!' });
    if (room.players.length >= 2) return cb({ error: 'الغرفة ممتلئة!' });

    const playerNum = room.players.length + 1;
    const spawnX = playerNum === 1 ? 100 : ARENA_W - 100;
    const spawnY = ARENA_H / 2;

    const player = {
      id: socket.id,
      num: playerNum,
      x: spawnX,
      y: spawnY,
      hp: 100,
      maxHp: 100,
      angle: 0,
      speed: PLAYER_SPEED,
      shield: false,
      shieldCooldown: 0,
      bombCooldown: 0,
      speedBoost: false,
      speedBoostTimer: 0,
      alive: true,
      kills: 0,
      name: `Player ${playerNum}`
    };

    room.players.push(player);
    players[socket.id] = { roomId, playerNum };

    socket.join(roomId);
    cb({ success: true, playerNum, roomId });

    if (room.players.length === 2) {
      room.started = true;
      room.powerups = [];
      spawnPowerup(room);
      spawnPowerup(room);
      spawnPowerup(room);
      io.to(roomId).emit('game-start', {
        players: room.players,
        powerups: room.powerups
      });
    }
  });

  socket.on('player-input', (input) => {
    const data = players[socket.id];
    if (!data) return;
    const room = rooms[data.roomId];
    if (!room || !room.started) return;

    const player = room.players.find(p => p.id === socket.id);
    if (!player || !player.alive) return;

    let actualSpeed = player.speed;
    if (player.speedBoost) actualSpeed *= 1.6;

    if (input.up) player.y -= actualSpeed;
    if (input.down) player.y += actualSpeed;
    if (input.left) player.x -= actualSpeed;
    if (input.right) player.x += actualSpeed;

    player.x = Math.max(SHIP_SIZE, Math.min(ARENA_W - SHIP_SIZE, player.x));
    player.y = Math.max(SHIP_SIZE, Math.min(ARENA_H - SHIP_SIZE, player.y));

    if (input.angle !== undefined) player.angle = input.angle;

    if (player.shieldCooldown > 0) player.shieldCooldown--;
    if (player.bombCooldown > 0) player.bombCooldown--;

    if (player.speedBoostTimer > 0) {
      player.speedBoostTimer--;
      if (player.speedBoostTimer <= 0) player.speedBoost = false;
    }

    player.shield = input.shield && player.shieldCooldown <= 0;

    if (input.shoot && !player.shield) {
      const lastShot = room.players._lastShot?.[socket.id] || 0;
      if (Date.now() - lastShot > 150) {
        if (!room.players._lastShot) room.players._lastShot = {};
        room.players._lastShot[socket.id] = Date.now();

        room.projectiles.push({
          x: player.x + Math.cos(player.angle) * SHIP_SIZE,
          y: player.y + Math.sin(player.angle) * SHIP_SIZE,
          vx: Math.cos(player.angle) * BULLET_SPEED,
          vy: Math.sin(player.angle) * BULLET_SPEED,
          owner: socket.id,
          ownerNum: player.num,
          damage: 10,
          life: 80
        });
      }
    }

    if (input.bomb && player.bombCooldown <= 0 && !player.shield) {
      player.bombCooldown = 300;
      room.projectiles.push({
        x: player.x,
        y: player.y,
        vx: 0,
        vy: 0,
        owner: socket.id,
        ownerNum: player.num,
        damage: 25,
        life: 30,
        isBomb: true,
        bombRadius: 0,
        bombMaxRadius: 150
      });
    }
  });

  socket.on('respawn', () => {
    const data = players[socket.id];
    if (!data) return;
    const room = rooms[data.roomId];
    if (!room) return;

    const player = room.players.find(p => p.id === socket.id);
    if (!player) return;

    player.alive = true;
    player.hp = player.maxHp;
    player.x = player.num === 1 ? 100 : ARENA_W - 100;
    player.y = ARENA_H / 2;
    player.shield = false;
    player.shieldCooldown = 0;
    player.bombCooldown = 0;
    player.speedBoost = false;
    player.speedBoostTimer = 0;

    io.to(data.roomId).emit('player-respawned', {
      playerId: socket.id,
      player: player
    });
  });

  socket.on('game-tick', () => {
    const data = players[socket.id];
    if (!data) return;
    const room = rooms[data.roomId];
    if (!room || !room.started) return;

    for (let i = room.projectiles.length - 1; i >= 0; i--) {
      const proj = room.projectiles[i];
      proj.x += proj.vx;
      proj.y += proj.vy;
      proj.life--;

      if (proj.isBomb) {
        proj.bombRadius = Math.min(proj.bombRadius + 8, proj.bombMaxRadius);
      }

      if (proj.life <= 0 || proj.x < -50 || proj.x > ARENA_W + 50 || proj.y < -50 || proj.y > ARENA_H + 50) {
        room.projectiles.splice(i, 1);
        continue;
      }

      for (const p of room.players) {
        if (p.id === proj.owner || !p.alive) continue;

        const dx = p.x - proj.x;
        const dy = p.y - proj.y;
        const dist = Math.sqrt(dx * dx + dy * dy);

        let hit = false;
        if (proj.isBomb) {
          if (dist < proj.bombRadius) hit = true;
        } else {
          if (dist < SHIP_SIZE + 5) hit = true;
        }

        if (hit && !p.shield) {
          p.hp -= proj.damage;
          io.to(data.roomId).emit('player-hit', {
            playerId: p.id,
            hp: p.hp,
            damage: proj.damage,
            x: proj.x,
            y: proj.y
          });

          if (!proj.isBomb) {
            room.projectiles.splice(i, 1);
          }

          if (p.hp <= 0) {
            p.alive = false;
            const killer = room.players.find(pl => pl.id === proj.owner);
            if (killer) killer.kills++;

            io.to(data.roomId).emit('player-destroyed', {
              playerId: p.id,
              killerId: proj.owner,
              x: p.x,
              y: p.y,
              kills: killer ? killer.kills : 0
            });
          }
          break;
        }
      }
    }

    for (let i = room.powerups.length - 1; i >= 0; i--) {
      const pu = room.powerups[i];
      for (const p of room.players) {
        if (!p.alive) continue;
        const dx = p.x - pu.x;
        const dy = p.y - pu.y;
        const dist = Math.sqrt(dx * dx + dy * dy);

        if (dist < SHIP_SIZE + 15) {
          if (pu.type === 'health') {
            p.hp = Math.min(p.hp + 25, p.maxHp);
          } else if (pu.type === 'speed') {
            p.speedBoost = true;
            p.speedBoostTimer = 300;
          } else if (pu.type === 'shield') {
            p.shield = true;
            p.shieldCooldown = 0;
            setTimeout(() => { p.shield = false; }, 3000);
          } else if (pu.type === 'damage') {
            room.projectiles.push({
              x: p.x, y: p.y,
              vx: Math.cos(p.angle) * BULLET_SPEED * 1.5,
              vy: Math.sin(p.angle) * BULLET_SPEED * 1.5,
              owner: p.id, ownerNum: p.num,
              damage: 20, life: 60
            });
          }

          room.powerups.splice(i, 1);
          io.to(data.roomId).emit('powerup-collected', {
            playerId: p.id,
            type: pu.type,
            powerups: room.powerups
          });
          break;
        }
      }
    }

    if (room.powerups.length < 2 && Math.random() < 0.005) {
      spawnPowerup(room);
      io.to(data.roomId).emit('powerup-spawned', { powerups: room.powerups });
    }
  });

  socket.on('request-state', (cb) => {
    const data = players[socket.id];
    if (!data) return cb(null);
    const room = rooms[data.roomId];
    if (!room) return cb(null);
    cb({
      players: room.players,
      projectiles: room.projectiles,
      powerups: room.powerups,
      started: room.started
    });
  });

  socket.on('disconnect', () => {
    const data = players[socket.id];
    if (data) {
      const room = rooms[data.roomId];
      if (room) {
        room.players = room.players.filter(p => p.id !== socket.id);
        if (room.players.length === 0) {
          delete rooms[data.roomId];
        } else {
          io.to(data.roomId).emit('player-left', { playerId: socket.id });
        }
      }
      delete players[socket.id];
    }
    console.log('Player disconnected:', socket.id);
  });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log(`Space Battle running on port ${PORT}`);
});
