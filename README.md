# 🎄 New Year Lotto – Real-time Multiplayer Lotto Game

A fully functional **online multiplayer Lotto (Bingo-style) game** for New Year celebrations.  
Supports up to **50 simultaneous players** with live number drawing, automatic win detection, and beautiful festive UI.

**Tech stack**
- Frontend: Vanilla HTML / CSS / JavaScript (no build step)
- Backend: [Supabase](https://supabase.com) (PostgreSQL + Realtime + RPC)
- Hosting: GitHub Pages (static frontend) + Supabase (backend)

---

## Features

### Room system
- Create a room → unique 6-character code generated
- Join with code + player name
- Max 50 players
- Live player list + connection count
- Only the **host** can start / pause / resume / restart
- Players cannot join after the game has started

### Lotto cards
- Every player receives **exactly 3 unique cards**
- Each card: 3 rows × 5 numbers (classic European layout)
- Numbers 1–90, no duplicates inside a card
- All three cards of a player are different
- Cards stay assigned for the whole game
- Matching numbers are highlighted in real time

### Live drawing
- Host draws random numbers 1–90 (no repeats)
- **All players see the exact same number at the same time**
- Large animated current-number circle
- History of all drawn numbers
- Supabase Realtime keeps every screen in sync

### Winning system
Automatic detection and room-wide announcement for:
1. **First row** completed on any card
2. **Second row** completed on any card
3. **Full card** (all 3 rows) → special confetti animation

- Announcements visible to **everyone**
- Each win announced only once
- Multiple players can win the same stage
- Public winners history panel

### Design
- Dark navy + gold New Year palette
- Snowfall animation
- Smooth transitions & responsive mobile-first layout

---

## Quick Start

### 1. Create a Supabase project

1. Go to [https://supabase.com](https://supabase.com) and create a free project.
2. Wait until the database is ready.
3. Open **SQL Editor** → New query.
4. Copy the entire contents of `supabase/schema.sql` and run it.
5. Go to **Database → Replication** (or **Publications**) and enable Realtime for the tables:
   - `rooms`
   - `players`
   - `winners`
6. Go to **Settings → API** and copy:
   - Project URL
   - `anon` `public` key

### 2. Configure the frontend

Open `src/js/config.js` and replace the placeholders:

```js
export const SUPABASE_URL = 'https://YOUR_PROJECT.supabase.co';
export const SUPABASE_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...';
```

### 3. Run locally

Simply open `index.html` in a browser, or use any static server:

```bash
# Python
python -m http.server 8080

# Node
npx serve .
```

Then visit `http://localhost:8080`.

### 4. Deploy to GitHub Pages

1. Create a new GitHub repository.
2. Push this project:

```bash
git init
git add .
git commit -m "New Year Lotto – multiplayer game"
git branch -M main
git remote add origin https://github.com/YOUR_USERNAME/new-year-lotto.git
git push -u origin main
```

3. In the repository go to **Settings → Pages**:
   - Source: Deploy from a branch
   - Branch: `main` / root
4. After a minute your game will be live at:  
   `https://YOUR_USERNAME.github.io/new-year-lotto/`

> **Important**: Because the frontend is public, never put the Supabase **service_role** key in the client. Only the `anon` key is used. All sensitive operations go through `SECURITY DEFINER` RPC functions.

---

## Project structure

```
new-year-lotto/
├── index.html                 # Single-page application entry
├── src/
│   ├── css/
│   │   └── styles.css         # New Year theme, responsive layout
│   └── js/
│       ├── config.js          # Supabase credentials (edit this)
│       └── app.js             # Full game logic, Realtime, UI
├── supabase/
│   └── schema.sql             # Complete database schema + RPCs
├── .env.example               # Example environment variables
├── .gitignore
└── README.md
```

---

## How the multiplayer sync works

1. **Room & player state** live in PostgreSQL (`rooms`, `players`, `winners`).
2. **Host actions** (draw number, start/pause/restart) call RPC functions that update the database.
3. Every client is subscribed to `postgres_changes` on the three tables via Supabase Realtime.
4. When a number is drawn:
   - The `rooms` row is updated → all clients receive the new `current_number` and `drawn_numbers`.
   - Each client calls `mark_and_check_wins` for its own cards.
   - New wins are inserted into `winners` → Realtime pushes the announcement to everyone.
5. Reconnecting players restore session from `localStorage` + `get_room_state` RPC, then re-subscribe.

This architecture does **not** rely on localStorage for multiplayer synchronization. LocalStorage is only used for session recovery (player_id / room_id).

---

## Security notes

- Only the host can draw numbers or change game status (enforced in RPC functions).
- Duplicate draws are impossible (server picks from remaining numbers).
- Players cannot modify other players’ cards.
- Win events have a unique constraint so each stage is announced only once per card.
- Row Level Security is enabled; public clients only have `SELECT`. All writes go through `SECURITY DEFINER` functions.
- Room codes use an unambiguous character set (no I/O/0/1).

---

## Environment variables

See `.env.example`. For GitHub Pages the values are hard-coded in `src/js/config.js` (public anon key only).

If you later move the frontend to a platform that supports env vars (Vercel, Netlify, Cloudflare Pages), you can inject them at build time.

---

## Testing checklist

- [ ] Create room → receive 6-char code and 3 cards
- [ ] Join room with second browser / incognito → both see each other
- [ ] Host starts game → both move to game screen
- [ ] Host draws → same number appears for everyone, cards highlight
- [ ] Complete a row → announcement + toast + winners list for all
- [ ] Full card → confetti + special overlay
- [ ] Pause / Resume
- [ ] Restart → back to lobby, cards & winners cleared
- [ ] Refresh page → session restored, still in room
- [ ] 3+ players, concurrent row completions

---

## License

MIT – free for personal and commercial New Year parties.

Happy New Year! 🎆
