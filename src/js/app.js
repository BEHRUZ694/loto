// =====================================================
// NEW YEAR LOTTO – Main Application
// =====================================================

import { SUPABASE_URL, SUPABASE_ANON_KEY, STORAGE_KEYS } from './config.js';

// ---------- Supabase client ----------
const { createClient } = supabase;
const sb = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
  realtime: { params: { eventsPerSecond: 20 } },
});

// ---------- State ----------
const state = {
  roomId: null,
  playerId: null,
  playerName: null,
  isHost: false,
  roomCode: null,
  status: 'waiting',
  cards: [],
  drawnNumbers: [],
  currentNumber: null,
  players: [],
  winners: [],
  channel: null,
  processingDraw: false,
};

// ---------- DOM helpers ----------
const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => document.querySelectorAll(sel);

function showScreen(id) {
  $$('.screen').forEach((s) => s.classList.remove('active'));
  $(`#screen-${id}`).classList.add('active');
}

function showLoading(text = 'Loading…') {
  $('#loading-text').textContent = text;
  $('#loading').classList.remove('hidden');
}
function hideLoading() {
  $('#loading').classList.add('hidden');
}

function toast(message, type = 'info', duration = 3500) {
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.textContent = message;
  $('#toast-container').appendChild(el);
  setTimeout(() => {
    el.style.opacity = '0';
    el.style.transition = 'opacity 0.3s';
    setTimeout(() => el.remove(), 300);
  }, duration);
}

function showWinnerOverlay(winType, playerName, cardNumber) {
  const titles = {
    first_row: '🎉 First Row!',
    second_row: '🌟 Second Row!',
    full_card: '🏆 FULL CARD!',
  };
  const icons = {
    first_row: '🎯',
    second_row: '✨',
    full_card: '👑',
  };
  $('#winner-icon').textContent = icons[winType] || '🎉';
  $('#winner-title').textContent = titles[winType] || 'Winner!';
  $('#winner-message').textContent = `${playerName} completed Card ${cardNumber}`;
  $('#winner-overlay').classList.remove('hidden');

  if (winType === 'full_card') {
    confetti({
      particleCount: 150,
      spread: 80,
      origin: { y: 0.6 },
      colors: ['#d4af37', '#f0d77b', '#ffffff', '#e74c3c', '#2ecc71'],
    });
    setTimeout(() => {
      confetti({ particleCount: 80, spread: 100, origin: { y: 0.5 } });
    }, 400);
  }

  setTimeout(() => {
    $('#winner-overlay').classList.add('hidden');
  }, winType === 'full_card' ? 4500 : 2800);
}

// ---------- Snowfall ----------
function initSnow() {
  const canvas = $('#snow-canvas');
  const ctx = canvas.getContext('2d');
  let flakes = [];
  const COUNT = 80;

  function resize() {
    canvas.width = window.innerWidth;
    canvas.height = window.innerHeight;
  }
  resize();
  window.addEventListener('resize', resize);

  for (let i = 0; i < COUNT; i++) {
    flakes.push({
      x: Math.random() * canvas.width,
      y: Math.random() * canvas.height,
      r: Math.random() * 2.5 + 0.5,
      s: Math.random() * 1.2 + 0.3,
      o: Math.random() * 0.5 + 0.3,
    });
  }

  function draw() {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = 'rgba(255,255,255,0.8)';
    flakes.forEach((f) => {
      ctx.globalAlpha = f.o;
      ctx.beginPath();
      ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
      ctx.fill();
      f.y += f.s;
      f.x += Math.sin(f.y * 0.01) * 0.4;
      if (f.y > canvas.height) {
        f.y = -5;
        f.x = Math.random() * canvas.width;
      }
    });
    ctx.globalAlpha = 1;
    requestAnimationFrame(draw);
  }
  draw();
}

// ---------- Card rendering ----------
function renderCards(cards) {
  const container = $('#player-cards');
  if (!cards || !cards.length) {
    container.innerHTML = '<p style="color:var(--text-muted)">No cards assigned</p>';
    return;
  }

  container.innerHTML = cards
    .map((card) => {
      const completedRows = countCompletedRows(card);
      let statusHtml = '';
      if (completedRows === 3) {
        statusHtml = '<span class="card-status full">FULL CARD</span>';
      } else if (completedRows === 2) {
        statusHtml = '<span class="card-status row2">2 Rows</span>';
      } else if (completedRows === 1) {
        statusHtml = '<span class="card-status row1">1 Row</span>';
      }

      const rowsHtml = card.rows
        .map((row, ri) => {
          const isComplete = row.every((_, ci) => card.marked[ri][ci] === true);
          const cells = row
            .map((num, ci) => {
              const marked = card.marked[ri][ci] === true;
              return `<div class="card-cell ${marked ? 'marked' : ''}">${num}</div>`;
            })
            .join('');
          return `<div class="card-row ${isComplete ? 'complete' : ''}">${cells}</div>`;
        })
        .join('');

      return `
        <div class="lotto-card ${completedRows === 3 ? 'full-win' : ''}" data-card-id="${card.id}">
          <div class="card-header">
            <span class="card-label">Card ${card.id}</span>
            ${statusHtml}
          </div>
          <div class="card-grid">${rowsHtml}</div>
        </div>`;
    })
    .join('');
}

function countCompletedRows(card) {
  let count = 0;
  for (let r = 0; r < 3; r++) {
    if (card.marked[r].every((m) => m === true)) count++;
  }
  return count;
}

function renderDrawnNumbers(numbers, current) {
  const grid = $('#drawn-numbers-grid');
  if (!numbers || !numbers.length) {
    grid.innerHTML = '<span style="color:var(--text-muted);font-size:0.8rem">None yet</span>';
    return;
  }
  grid.innerHTML = numbers
    .map(
      (n) =>
        `<div class="drawn-num ${n === current ? 'latest' : ''}">${n}</div>`
    )
    .join('');
  // Scroll to end
  grid.scrollTop = grid.scrollHeight;
}

function renderWinners(winners) {
  const list = $('#winners-list');
  if (!winners || !winners.length) {
    list.innerHTML = '<li class="empty">No winners yet</li>';
    return;
  }
  const labels = {
    first_row: 'First Row',
    second_row: 'Second Row',
    full_card: 'Full Card 🏆',
  };
  list.innerHTML = winners
    .map(
      (w) => `
    <li>
      <span class="win-type ${w.win_type}">${labels[w.win_type] || w.win_type}</span>
      <span class="win-detail">${w.player_name} · Card ${w.card_number}</span>
    </li>`
    )
    .join('');
}

function renderPlayerList(players, listId) {
  const list = $(listId);
  if (!players || !players.length) {
    list.innerHTML = '';
    return;
  }
  list.innerHTML = players
    .map((p) => {
      const initial = (p.name || '?')[0].toUpperCase();
      const hostTag = p.is_host ? '<span class="host-tag">HOST</span>' : '';
      const offline = p.is_connected === false ? 'disconnected' : '';
      return `
        <li class="${offline}">
          <div class="avatar">${initial}</div>
          <span class="name">${escapeHtml(p.name)}</span>
          ${hostTag}
        </li>`;
    })
    .join('');
}

function escapeHtml(str) {
  const d = document.createElement('div');
  d.textContent = str;
  return d.innerHTML;
}

function updatePlayerCounts() {
  const connected = state.players.filter((p) => p.is_connected !== false).length;
  const total = state.players.length;
  $('#lobby-player-count').textContent = connected;
  $('#lobby-live-count').textContent = `(${connected})`;
  $('#game-player-count').textContent = connected;
}

function updateStatusBadges() {
  const map = {
    waiting: 'WAITING',
    playing: 'PLAYING',
    paused: 'PAUSED',
    finished: 'FINISHED',
  };
  const label = map[state.status] || state.status.toUpperCase();
  ['#lobby-status-badge', '#game-status-badge'].forEach((sel) => {
    const el = $(sel);
    if (el) {
      el.textContent = label;
      el.className = `status-badge ${state.status}`;
    }
  });
}

function updateHostControls() {
  const isHost = state.isHost;
  $('#host-controls-lobby').classList.toggle('hidden', !isHost);
  $('#guest-waiting').classList.toggle('hidden', isHost);
  $('#host-draw-controls').classList.toggle('hidden', !isHost);

  const playing = state.status === 'playing';
  const paused = state.status === 'paused';
  $('#btn-draw').disabled = !playing || state.processingDraw;
  $('#btn-pause').classList.toggle('hidden', !playing);
  $('#btn-resume').classList.toggle('hidden', !paused);
}

function setCurrentNumber(num) {
  const el = $('#current-number');
  el.textContent = num ?? '—';
  if (num != null) {
    el.classList.remove('pop');
    void el.offsetWidth; // reflow
    el.classList.add('pop');
  }
  $('#drawn-count').textContent = state.drawnNumbers.length;
}

// ---------- API calls (via RPC) ----------
async function apiCreateRoom(name) {
  const { data, error } = await sb.rpc('create_room', { p_player_name: name });
  if (error) throw error;
  return data;
}

async function apiJoinRoom(code, name) {
  const { data, error } = await sb.rpc('join_room', {
    p_code: code,
    p_player_name: name,
  });
  if (error) throw error;
  return data;
}

async function apiDrawNumber() {
  const { data, error } = await sb.rpc('draw_number', {
    p_room_id: state.roomId,
    p_player_id: state.playerId,
  });
  if (error) throw error;
  return data;
}

async function apiSetStatus(status) {
  const { data, error } = await sb.rpc('set_game_status', {
    p_room_id: state.roomId,
    p_player_id: state.playerId,
    p_status: status,
  });
  if (error) throw error;
  return data;
}

async function apiMarkAndCheck(number) {
  const { data, error } = await sb.rpc('mark_and_check_wins', {
    p_room_id: state.roomId,
    p_player_id: state.playerId,
    p_number: number,
  });
  if (error) throw error;
  return data;
}

async function apiGetRoomState() {
  const { data, error } = await sb.rpc('get_room_state', {
    p_room_id: state.roomId,
  });
  if (error) throw error;
  return data;
}

async function apiUpdatePresence(connected = true) {
  if (!state.playerId) return;
  await sb.rpc('update_presence', {
    p_player_id: state.playerId,
    p_connected: connected,
  });
}

// ---------- Realtime subscription ----------
function subscribeToRoom() {
  if (state.channel) {
    sb.removeChannel(state.channel);
  }

  state.channel = sb
    .channel(`room:${state.roomId}`)
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'rooms', filter: `id=eq.${state.roomId}` },
      handleRoomChange
    )
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'players', filter: `room_id=eq.${state.roomId}` },
      handlePlayerChange
    )
    .on(
      'postgres_changes',
      { event: 'INSERT', schema: 'public', table: 'winners', filter: `room_id=eq.${state.roomId}` },
      handleWinnerInsert
    )
    .subscribe((status) => {
      if (status === 'SUBSCRIBED') {
        console.log('Realtime subscribed');
      }
    });
}

function handleRoomChange(payload) {
  const room = payload.new;
  if (!room) return;

  const prevStatus = state.status;
  const prevDrawnLen = state.drawnNumbers.length;

  state.status = room.status;
  state.drawnNumbers = room.drawn_numbers || [];
  state.currentNumber = room.current_number;

  updateStatusBadges();
  updateHostControls();
  setCurrentNumber(state.currentNumber);
  renderDrawnNumbers(state.drawnNumbers, state.currentNumber);

  // New number drawn → mark our cards
  if (
    room.current_number != null &&
    state.drawnNumbers.length > prevDrawnLen &&
    state.playerId
  ) {
    markLocalAndSync(room.current_number);
  }

  // Status transitions
  if (prevStatus === 'waiting' && room.status === 'playing') {
    showScreen('game');
    toast('Game started! Good luck 🎄', 'success');
  }
  if (room.status === 'paused') {
    toast('Game paused by host', 'info');
  }
  if (room.status === 'playing' && prevStatus === 'paused') {
    toast('Game resumed!', 'success');
  }
  if (room.status === 'waiting' && prevStatus !== 'waiting') {
    // Restarted
    state.cards = state.cards.map((c) => ({
      ...c,
      marked: [
        [false, false, false, false, false],
        [false, false, false, false, false],
        [false, false, false, false, false],
      ],
    }));
    state.winners = [];
    renderCards(state.cards);
    renderWinners([]);
    showScreen('lobby');
    toast('Game restarted – back to lobby', 'info');
  }
}

async function handlePlayerChange(payload) {
  // Refresh full player list for accuracy
  try {
    const data = await apiGetRoomState();
    if (data && data.players) {
      state.players = data.players;
      // Update our own cards if they changed (e.g. after mark)
      const me = data.players.find((p) => p.id === state.playerId);
      if (me && me.cards) {
        state.cards = me.cards;
        renderCards(state.cards);
      }
      renderPlayerList(state.players, '#lobby-player-list');
      renderPlayerList(state.players, '#game-player-list');
      updatePlayerCounts();
    }
  } catch (e) {
    console.warn('Player refresh failed', e);
  }
}

function handleWinnerInsert(payload) {
  const w = payload.new;
  if (!w) return;

  // Avoid duplicate in local list
  if (state.winners.some((x) => x.id === w.id)) return;

  state.winners = [...state.winners, w];
  renderWinners(state.winners);

  // Show overlay for everyone
  showWinnerOverlay(w.win_type, w.player_name, w.card_number);

  const labels = {
    first_row: 'completed the first row',
    second_row: 'completed the second row',
    full_card: 'got a FULL CARD',
  };
  toast(
    `${w.player_name} ${labels[w.win_type] || 'won'} on Card ${w.card_number}!`,
    'success',
    4000
  );
}

async function markLocalAndSync(number) {
  try {
    const result = await apiMarkAndCheck(number);
    if (result && result.cards) {
      state.cards = result.cards;
      renderCards(state.cards);
    }
    // new_wins are also inserted into DB → Realtime will fire handleWinnerInsert
  } catch (e) {
    console.warn('Mark failed', e);
    // Fallback: mark locally so UI stays responsive
    state.cards = state.cards.map((card) => {
      const marked = card.marked.map((row, ri) =>
        row.map((m, ci) => m || card.rows[ri][ci] === number)
      );
      return { ...card, marked };
    });
    renderCards(state.cards);
  }
}

// ---------- Session persistence ----------
function saveSession() {
  localStorage.setItem(STORAGE_KEYS.PLAYER_ID, state.playerId || '');
  localStorage.setItem(STORAGE_KEYS.ROOM_ID, state.roomId || '');
  localStorage.setItem(STORAGE_KEYS.PLAYER_NAME, state.playerName || '');
}

function clearSession() {
  localStorage.removeItem(STORAGE_KEYS.PLAYER_ID);
  localStorage.removeItem(STORAGE_KEYS.ROOM_ID);
  localStorage.removeItem(STORAGE_KEYS.PLAYER_NAME);
}

async function tryRestoreSession() {
  const playerId = localStorage.getItem(STORAGE_KEYS.PLAYER_ID);
  const roomId = localStorage.getItem(STORAGE_KEYS.ROOM_ID);
  if (!playerId || !roomId) return false;

  showLoading('Reconnecting…');
  try {
    state.playerId = playerId;
    state.roomId = roomId;
    const data = await apiGetRoomState();
    if (!data || !data.room) {
      clearSession();
      hideLoading();
      return false;
    }

    const me = (data.players || []).find((p) => p.id === playerId);
    if (!me) {
      clearSession();
      hideLoading();
      return false;
    }

    state.playerName = me.name;
    state.isHost = me.is_host;
    state.cards = me.cards || [];
    state.roomCode = data.room.code;
    state.status = data.room.status;
    state.drawnNumbers = data.room.drawn_numbers || [];
    state.currentNumber = data.room.current_number;
    state.players = data.players || [];
    state.winners = data.winners || [];

    await apiUpdatePresence(true);
    subscribeToRoom();
    enterRoomUI();
    hideLoading();
    toast('Reconnected successfully', 'success');
    return true;
  } catch (e) {
    console.warn('Restore failed', e);
    clearSession();
    hideLoading();
    return false;
  }
}

function enterRoomUI() {
  $('#lobby-code').textContent = state.roomCode;
  $('#game-code').textContent = state.roomCode;
  $('#your-name-label').textContent = `· ${state.playerName}`;

  renderCards(state.cards);
  renderDrawnNumbers(state.drawnNumbers, state.currentNumber);
  setCurrentNumber(state.currentNumber);
  renderWinners(state.winners);
  renderPlayerList(state.players, '#lobby-player-list');
  renderPlayerList(state.players, '#game-player-list');
  updatePlayerCounts();
  updateStatusBadges();
  updateHostControls();

  if (state.status === 'waiting') {
    showScreen('lobby');
  } else {
    showScreen('game');
  }
}

// ---------- Event handlers ----------
function bindEvents() {
  // Home
  $('#btn-show-create').addEventListener('click', () => {
    $('#form-create').classList.remove('hidden');
    $('#form-join').classList.add('hidden');
    $('#input-create-name').focus();
  });
  $('#btn-show-join').addEventListener('click', () => {
    $('#form-join').classList.remove('hidden');
    $('#form-create').classList.add('hidden');
    $('#input-join-code').focus();
  });
  $('#btn-cancel-create').addEventListener('click', () => {
    $('#form-create').classList.add('hidden');
  });
  $('#btn-cancel-join').addEventListener('click', () => {
    $('#form-join').classList.add('hidden');
  });

  $('#btn-create').addEventListener('click', onCreateRoom);
  $('#btn-join').addEventListener('click', onJoinRoom);

  // Enter key support
  $('#input-create-name').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') onCreateRoom();
  });
  $('#input-join-name').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') onJoinRoom();
  });
  $('#input-join-code').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') $('#input-join-name').focus();
  });

  // Lobby
  $('#btn-copy-code').addEventListener('click', () => {
    navigator.clipboard.writeText(state.roomCode).then(() => {
      toast('Room code copied!', 'success');
    });
  });
  $('#btn-start-game').addEventListener('click', onStartGame);

  // Game host controls
  $('#btn-draw').addEventListener('click', onDraw);
  $('#btn-pause').addEventListener('click', () => onSetStatus('paused'));
  $('#btn-resume').addEventListener('click', () => onSetStatus('playing'));
  $('#btn-restart').addEventListener('click', onRestart);

  // Presence
  window.addEventListener('beforeunload', () => {
    apiUpdatePresence(false);
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && state.playerId) {
      apiUpdatePresence(true);
    }
  });
}

async function onCreateRoom() {
  const name = $('#input-create-name').value.trim();
  if (name.length < 2) {
    toast('Name must be at least 2 characters', 'error');
    return;
  }
  showLoading('Creating room…');
  try {
    const data = await apiCreateRoom(name);
    state.roomId = data.room_id;
    state.playerId = data.player_id;
    state.playerName = name;
    state.isHost = true;
    state.roomCode = data.code;
    state.cards = data.cards;
    state.status = 'waiting';
    state.drawnNumbers = [];
    state.currentNumber = null;
    state.players = [
      { id: data.player_id, name, is_host: true, is_connected: true, cards: data.cards },
    ];
    state.winners = [];

    saveSession();
    subscribeToRoom();
    enterRoomUI();
    hideLoading();
    toast(`Room ${data.code} created!`, 'success');
  } catch (e) {
    hideLoading();
    toast(e.message || 'Failed to create room', 'error');
    console.error(e);
  }
}

async function onJoinRoom() {
  const code = $('#input-join-code').value.trim().toUpperCase();
  const name = $('#input-join-name').value.trim();
  if (code.length !== 6) {
    toast('Enter a valid 6-character room code', 'error');
    return;
  }
  if (name.length < 2) {
    toast('Name must be at least 2 characters', 'error');
    return;
  }
  showLoading('Joining room…');
  try {
    const data = await apiJoinRoom(code, name);
    state.roomId = data.room_id;
    state.playerId = data.player_id;
    state.playerName = name;
    state.isHost = false;
    state.roomCode = data.code;
    state.cards = data.cards;
    state.status = data.status || 'waiting';
    state.drawnNumbers = [];
    state.currentNumber = null;
    state.winners = [];

    // Fetch full state
    const full = await apiGetRoomState();
    state.players = full.players || [];
    state.drawnNumbers = full.room.drawn_numbers || [];
    state.currentNumber = full.room.current_number;
    state.winners = full.winners || [];
    state.status = full.room.status;

    saveSession();
    subscribeToRoom();
    enterRoomUI();
    hideLoading();
    toast(`Joined room ${data.code}!`, 'success');
  } catch (e) {
    hideLoading();
    toast(e.message || 'Failed to join room', 'error');
    console.error(e);
  }
}

async function onStartGame() {
  showLoading('Starting…');
  try {
    await apiSetStatus('playing');
    hideLoading();
  } catch (e) {
    hideLoading();
    toast(e.message || 'Could not start game', 'error');
  }
}

async function onDraw() {
  if (state.processingDraw || state.status !== 'playing') return;
  state.processingDraw = true;
  updateHostControls();
  try {
    const result = await apiDrawNumber();
    // Realtime will update everyone; we also update locally for snappiness
    state.drawnNumbers = result.drawn_numbers;
    state.currentNumber = result.number;
    setCurrentNumber(result.number);
    renderDrawnNumbers(state.drawnNumbers, result.number);
    // Mark our own cards
    await markLocalAndSync(result.number);
  } catch (e) {
    toast(e.message || 'Draw failed', 'error');
  } finally {
    state.processingDraw = false;
    updateHostControls();
  }
}

async function onSetStatus(status) {
  try {
    await apiSetStatus(status);
  } catch (e) {
    toast(e.message || 'Action failed', 'error');
  }
}

async function onRestart() {
  if (!confirm('Restart the game? All drawn numbers and winners will be cleared.')) return;
  showLoading('Restarting…');
  try {
    await apiSetStatus('waiting');
    hideLoading();
  } catch (e) {
    hideLoading();
    toast(e.message || 'Restart failed', 'error');
  }
}

// ---------- Boot ----------
async function init() {
  // Guard: config must be set
  if (
    SUPABASE_URL === 'YOUR_SUPABASE_URL' ||
    SUPABASE_ANON_KEY === 'YOUR_SUPABASE_ANON_KEY'
  ) {
    document.body.innerHTML = `
      <div style="min-height:100dvh;display:flex;align-items:center;justify-content:center;background:#0a1628;color:#f8f1e3;font-family:system-ui;padding:2rem;text-align:center">
        <div style="max-width:480px">
          <h1 style="color:#d4af37;margin-bottom:1rem">Configuration Required</h1>
          <p style="margin-bottom:1rem;line-height:1.6">
            Open <code style="background:#1a3355;padding:2px 6px;border-radius:4px">src/js/config.js</code>
            and replace <strong>YOUR_SUPABASE_URL</strong> and <strong>YOUR_SUPABASE_ANON_KEY</strong>
            with your Supabase project credentials.
          </p>
          <p style="color:#8fa3bf;font-size:0.9rem">
            See README.md for full setup instructions.
          </p>
        </div>
      </div>`;
    return;
  }

  initSnow();
  bindEvents();

  const restored = await tryRestoreSession();
  if (!restored) {
    showScreen('home');
  }
}

init();
