-- =====================================================
-- NEW YEAR LOTTO - SUPABASE SCHEMA
-- Run this in Supabase SQL Editor
-- =====================================================

-- Enable required extensions
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- =====================================================
-- ROOMS TABLE
-- =====================================================
CREATE TABLE IF NOT EXISTS rooms (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  code VARCHAR(6) UNIQUE NOT NULL,
  host_id UUID,
  status VARCHAR(20) NOT NULL DEFAULT 'waiting'
    CHECK (status IN ('waiting', 'playing', 'paused', 'finished')),
  drawn_numbers INTEGER[] NOT NULL DEFAULT '{}',
  current_number INTEGER,
  max_players INTEGER NOT NULL DEFAULT 50,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Index for fast room code lookup
CREATE INDEX IF NOT EXISTS idx_rooms_code ON rooms(code);
CREATE INDEX IF NOT EXISTS idx_rooms_status ON rooms(status);

-- =====================================================
-- PLAYERS TABLE
-- =====================================================
CREATE TABLE IF NOT EXISTS players (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  room_id UUID NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  name VARCHAR(50) NOT NULL,
  is_host BOOLEAN NOT NULL DEFAULT FALSE,
  -- cards: JSONB array of 3 cards.
  -- Each card: { "id": 1|2|3, "rows": [[n1..n5], [n6..n10], [n11..n15]], "marked": [[bool x5] x3] }
  cards JSONB NOT NULL DEFAULT '[]',
  is_connected BOOLEAN NOT NULL DEFAULT TRUE,
  last_seen TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(room_id, name)
);

CREATE INDEX IF NOT EXISTS idx_players_room_id ON players(room_id);
CREATE INDEX IF NOT EXISTS idx_players_is_host ON players(room_id, is_host);

-- =====================================================
-- WINNERS TABLE (public history of all winning events)
-- =====================================================
CREATE TABLE IF NOT EXISTS winners (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  room_id UUID NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  player_id UUID NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  player_name VARCHAR(50) NOT NULL,
  card_number INTEGER NOT NULL CHECK (card_number BETWEEN 1 AND 3),
  win_type VARCHAR(20) NOT NULL CHECK (win_type IN ('first_row', 'second_row', 'full_card')),
  row_index INTEGER, -- 0,1,2 for row wins; null for full_card
  announced_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  -- Prevent duplicate announcements for same player+card+type
  UNIQUE(room_id, player_id, card_number, win_type)
);

CREATE INDEX IF NOT EXISTS idx_winners_room_id ON winners(room_id);
CREATE INDEX IF NOT EXISTS idx_winners_announced ON winners(room_id, announced_at DESC);

-- =====================================================
-- FUNCTION: Generate unique 6-character room code
-- =====================================================
CREATE OR REPLACE FUNCTION generate_room_code()
RETURNS VARCHAR(6) AS $$
DECLARE
  chars TEXT := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; -- no I,O,0,1 to avoid confusion
  result VARCHAR(6) := '';
  i INTEGER;
  exists_already BOOLEAN;
BEGIN
  LOOP
    result := '';
    FOR i IN 1..6 LOOP
      result := result || substr(chars, floor(random() * length(chars) + 1)::int, 1);
    END LOOP;
    SELECT EXISTS(SELECT 1 FROM rooms WHERE code = result) INTO exists_already;
    EXIT WHEN NOT exists_already;
  END LOOP;
  RETURN result;
END;
$$ LANGUAGE plpgsql;

-- =====================================================
-- FUNCTION: Create a new room + host player
-- Returns room_id, code, player_id
-- =====================================================
CREATE OR REPLACE FUNCTION create_room(p_player_name VARCHAR(50))
RETURNS JSON AS $$
DECLARE
  v_room_id UUID;
  v_code VARCHAR(6);
  v_player_id UUID;
  v_cards JSONB;
BEGIN
  IF length(trim(p_player_name)) < 2 THEN
    RAISE EXCEPTION 'Name must be at least 2 characters';
  END IF;

  v_code := generate_room_code();
  v_cards := generate_player_cards();

  INSERT INTO rooms (code, status)
  VALUES (v_code, 'waiting')
  RETURNING id INTO v_room_id;

  INSERT INTO players (room_id, name, is_host, cards)
  VALUES (v_room_id, trim(p_player_name), TRUE, v_cards)
  RETURNING id INTO v_player_id;

  -- Set host_id on room
  UPDATE rooms SET host_id = v_player_id WHERE id = v_room_id;

  RETURN json_build_object(
    'room_id', v_room_id,
    'code', v_code,
    'player_id', v_player_id,
    'cards', v_cards,
    'is_host', true
  );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- =====================================================
-- FUNCTION: Generate 3 unique lotto cards for a player
-- Each card has 3 rows × 5 numbers (classic European style)
-- Numbers 1-90, no duplicates inside a card, all 3 cards different
-- =====================================================
CREATE OR REPLACE FUNCTION generate_player_cards()
RETURNS JSONB AS $$
DECLARE
  all_cards JSONB := '[]'::JSONB;
  used_sets TEXT[] := '{}';
  card_nums INTEGER[];
  rows INTEGER[][];
  card_obj JSONB;
  i INTEGER;
  j INTEGER;
  k INTEGER;
  num INTEGER;
  attempts INTEGER;
  set_key TEXT;
BEGIN
  FOR i IN 1..3 LOOP
    attempts := 0;
    LOOP
      attempts := attempts + 1;
      IF attempts > 100 THEN
        RAISE EXCEPTION 'Could not generate unique cards';
      END IF;

      -- Pick 15 unique numbers from 1-90
      card_nums := ARRAY(
        SELECT n FROM generate_series(1, 90) n
        ORDER BY random()
        LIMIT 15
      );

      -- Sort for consistent set key
      set_key := array_to_string(ARRAY(SELECT unnest(card_nums) ORDER BY 1), ',');

      -- Ensure this exact set of 15 numbers hasn't been used yet for this player
      IF NOT (set_key = ANY(used_sets)) THEN
        used_sets := array_append(used_sets, set_key);
        EXIT;
      END IF;
    END LOOP;

    -- Distribute the 15 numbers into 3 rows of 5, sorted per row
    -- Sort the numbers first, then split
    card_nums := ARRAY(SELECT unnest(card_nums) ORDER BY 1);

    rows := ARRAY[
      card_nums[1:5],
      card_nums[6:10],
      card_nums[11:15]
    ];

    -- Build card object with marked flags (all false initially)
    card_obj := jsonb_build_object(
      'id', i,
      'rows', to_jsonb(rows),
      'marked', '[[false,false,false,false,false],[false,false,false,false,false],[false,false,false,false,false]]'::jsonb
    );

    all_cards := all_cards || jsonb_build_array(card_obj);
  END LOOP;

  RETURN all_cards;
END;
$$ LANGUAGE plpgsql;

-- =====================================================
-- FUNCTION: Join an existing room
-- =====================================================
CREATE OR REPLACE FUNCTION join_room(p_code VARCHAR(6), p_player_name VARCHAR(50))
RETURNS JSON AS $$
DECLARE
  v_room RECORD;
  v_player_id UUID;
  v_cards JSONB;
  v_player_count INTEGER;
BEGIN
  IF length(trim(p_player_name)) < 2 THEN
    RAISE EXCEPTION 'Name must be at least 2 characters';
  END IF;

  SELECT * INTO v_room FROM rooms WHERE code = upper(trim(p_code));
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Room not found';
  END IF;

  IF v_room.status <> 'waiting' THEN
    RAISE EXCEPTION 'Game already started. Cannot join.';
  END IF;

  SELECT COUNT(*) INTO v_player_count FROM players WHERE room_id = v_room.id AND is_connected = TRUE;
  IF v_player_count >= v_room.max_players THEN
    RAISE EXCEPTION 'Room is full (max % players)', v_room.max_players;
  END IF;

  -- Check name uniqueness in room
  IF EXISTS (SELECT 1 FROM players WHERE room_id = v_room.id AND lower(name) = lower(trim(p_player_name))) THEN
    RAISE EXCEPTION 'Name already taken in this room';
  END IF;

  v_cards := generate_player_cards();

  INSERT INTO players (room_id, name, is_host, cards)
  VALUES (v_room.id, trim(p_player_name), FALSE, v_cards)
  RETURNING id INTO v_player_id;

  RETURN json_build_object(
    'room_id', v_room.id,
    'code', v_room.code,
    'player_id', v_player_id,
    'cards', v_cards,
    'is_host', false,
    'status', v_room.status
  );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- =====================================================
-- FUNCTION: Draw next number (HOST ONLY)
-- =====================================================
CREATE OR REPLACE FUNCTION draw_number(p_room_id UUID, p_player_id UUID)
RETURNS JSON AS $$
DECLARE
  v_room RECORD;
  v_player RECORD;
  available INTEGER[];
  next_num INTEGER;
  new_drawn INTEGER[];
BEGIN
  SELECT * INTO v_room FROM rooms WHERE id = p_room_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Room not found';
  END IF;

  SELECT * INTO v_player FROM players WHERE id = p_player_id AND room_id = p_room_id;
  IF NOT FOUND OR NOT v_player.is_host THEN
    RAISE EXCEPTION 'Only the host can draw numbers';
  END IF;

  IF v_room.status <> 'playing' THEN
    RAISE EXCEPTION 'Game is not in playing state';
  END IF;

  -- Available numbers = 1..90 minus already drawn
  available := ARRAY(
    SELECT n FROM generate_series(1, 90) n
    WHERE NOT (n = ANY(v_room.drawn_numbers))
  );

  IF array_length(available, 1) IS NULL OR array_length(available, 1) = 0 THEN
    RAISE EXCEPTION 'All numbers have been drawn';
  END IF;

  -- Pick random
  next_num := available[1 + floor(random() * array_length(available, 1))::int];
  new_drawn := array_append(v_room.drawn_numbers, next_num);

  UPDATE rooms
  SET drawn_numbers = new_drawn,
      current_number = next_num,
      updated_at = NOW()
  WHERE id = p_room_id;

  RETURN json_build_object(
    'number', next_num,
    'drawn_numbers', new_drawn,
    'remaining', 90 - array_length(new_drawn, 1)
  );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- =====================================================
-- FUNCTION: Start / Pause / Resume / Restart game (HOST ONLY)
-- =====================================================
CREATE OR REPLACE FUNCTION set_game_status(
  p_room_id UUID,
  p_player_id UUID,
  p_status VARCHAR(20)
)
RETURNS JSON AS $$
DECLARE
  v_room RECORD;
  v_player RECORD;
BEGIN
  IF p_status NOT IN ('waiting', 'playing', 'paused', 'finished') THEN
    RAISE EXCEPTION 'Invalid status';
  END IF;

  SELECT * INTO v_room FROM rooms WHERE id = p_room_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Room not found'; END IF;

  SELECT * INTO v_player FROM players WHERE id = p_player_id AND room_id = p_room_id;
  IF NOT FOUND OR NOT v_player.is_host THEN
    RAISE EXCEPTION 'Only the host can change game status';
  END IF;

  -- On restart: clear drawn numbers and winners, reset player marks
  IF p_status = 'waiting' AND v_room.status IN ('playing', 'paused', 'finished') THEN
    UPDATE rooms
    SET status = 'waiting',
        drawn_numbers = '{}',
        current_number = NULL,
        updated_at = NOW()
    WHERE id = p_room_id;

    -- Reset all player card marks
    UPDATE players
    SET cards = (
      SELECT jsonb_agg(
        jsonb_set(card, '{marked}', '[[false,false,false,false,false],[false,false,false,false,false],[false,false,false,false,false]]'::jsonb)
      )
      FROM jsonb_array_elements(cards) AS card
    )
    WHERE room_id = p_room_id;

    DELETE FROM winners WHERE room_id = p_room_id;

  ELSE
    UPDATE rooms
    SET status = p_status, updated_at = NOW()
    WHERE id = p_room_id;
  END IF;

  RETURN json_build_object('status', p_status);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- =====================================================
-- FUNCTION: Mark numbers on a player's cards after a draw
-- Called by each client (or can be called server-side)
-- Also detects and records new wins
-- =====================================================
CREATE OR REPLACE FUNCTION mark_and_check_wins(
  p_room_id UUID,
  p_player_id UUID,
  p_number INTEGER
)
RETURNS JSON AS $$
DECLARE
  v_player RECORD;
  v_cards JSONB;
  v_card JSONB;
  v_rows JSONB;
  v_marked JSONB;
  v_new_marked JSONB;
  v_new_cards JSONB := '[]'::JSONB;
  card_idx INTEGER;
  row_idx INTEGER;
  col_idx INTEGER;
  row_complete BOOLEAN;
  completed_rows INTEGER;
  win_type TEXT;
  new_wins JSONB := '[]'::JSONB;
  existing_win BOOLEAN;
BEGIN
  SELECT * INTO v_player FROM players WHERE id = p_player_id AND room_id = p_room_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Player not found';
  END IF;

  v_cards := v_player.cards;

  FOR card_idx IN 0..jsonb_array_length(v_cards)-1 LOOP
    v_card := v_cards->card_idx;
    v_rows := v_card->'rows';
    v_marked := v_card->'marked';
    v_new_marked := v_marked;

    -- Mark the number if present
    FOR row_idx IN 0..2 LOOP
      FOR col_idx IN 0..4 LOOP
        IF (v_rows->row_idx->col_idx)::int = p_number THEN
          v_new_marked := jsonb_set(
            v_new_marked,
            ARRAY[row_idx::text, col_idx::text],
            'true'::jsonb
          );
        END IF;
      END LOOP;
    END LOOP;

    -- Count completed rows
    completed_rows := 0;
    FOR row_idx IN 0..2 LOOP
      row_complete := TRUE;
      FOR col_idx IN 0..4 LOOP
        IF (v_new_marked->row_idx->col_idx)::boolean IS NOT TRUE THEN
          row_complete := FALSE;
          EXIT;
        END IF;
      END LOOP;
      IF row_complete THEN
        completed_rows := completed_rows + 1;
      END IF;
    END LOOP;

    -- Determine win type based on completed rows
    -- We record progressive wins: first_row when >=1, second_row when >=2, full_card when =3
    IF completed_rows >= 1 THEN
      SELECT EXISTS(
        SELECT 1 FROM winners
        WHERE room_id = p_room_id AND player_id = p_player_id
          AND card_number = (v_card->>'id')::int AND win_type = 'first_row'
      ) INTO existing_win;
      IF NOT existing_win THEN
        INSERT INTO winners (room_id, player_id, player_name, card_number, win_type, row_index)
        VALUES (p_room_id, p_player_id, v_player.name, (v_card->>'id')::int, 'first_row', 0)
        ON CONFLICT DO NOTHING;
        new_wins := new_wins || jsonb_build_array(jsonb_build_object(
          'player_name', v_player.name,
          'card_number', (v_card->>'id')::int,
          'win_type', 'first_row'
        ));
      END IF;
    END IF;

    IF completed_rows >= 2 THEN
      SELECT EXISTS(
        SELECT 1 FROM winners
        WHERE room_id = p_room_id AND player_id = p_player_id
          AND card_number = (v_card->>'id')::int AND win_type = 'second_row'
      ) INTO existing_win;
      IF NOT existing_win THEN
        INSERT INTO winners (room_id, player_id, player_name, card_number, win_type, row_index)
        VALUES (p_room_id, p_player_id, v_player.name, (v_card->>'id')::int, 'second_row', 1)
        ON CONFLICT DO NOTHING;
        new_wins := new_wins || jsonb_build_array(jsonb_build_object(
          'player_name', v_player.name,
          'card_number', (v_card->>'id')::int,
          'win_type', 'second_row'
        ));
      END IF;
    END IF;

    IF completed_rows = 3 THEN
      SELECT EXISTS(
        SELECT 1 FROM winners
        WHERE room_id = p_room_id AND player_id = p_player_id
          AND card_number = (v_card->>'id')::int AND win_type = 'full_card'
      ) INTO existing_win;
      IF NOT existing_win THEN
        INSERT INTO winners (room_id, player_id, player_name, card_number, win_type, row_index)
        VALUES (p_room_id, p_player_id, v_player.name, (v_card->>'id')::int, 'full_card', NULL)
        ON CONFLICT DO NOTHING;
        new_wins := new_wins || jsonb_build_array(jsonb_build_object(
          'player_name', v_player.name,
          'card_number', (v_card->>'id')::int,
          'win_type', 'full_card'
        ));
      END IF;
    END IF;

    -- Update card with new marked state
    v_card := jsonb_set(v_card, '{marked}', v_new_marked);
    v_new_cards := v_new_cards || jsonb_build_array(v_card);
  END LOOP;

  -- Persist updated cards
  UPDATE players SET cards = v_new_cards, last_seen = NOW() WHERE id = p_player_id;

  RETURN json_build_object(
    'cards', v_new_cards,
    'new_wins', new_wins
  );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- =====================================================
-- FUNCTION: Update player presence / reconnect
-- =====================================================
CREATE OR REPLACE FUNCTION update_presence(p_player_id UUID, p_connected BOOLEAN DEFAULT TRUE)
RETURNS VOID AS $$
BEGIN
  UPDATE players
  SET is_connected = p_connected, last_seen = NOW()
  WHERE id = p_player_id;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- =====================================================
-- FUNCTION: Get full room state (for reconnect / initial load)
-- =====================================================
CREATE OR REPLACE FUNCTION get_room_state(p_room_id UUID)
RETURNS JSON AS $$
DECLARE
  v_room RECORD;
  v_players JSON;
  v_winners JSON;
BEGIN
  SELECT * INTO v_room FROM rooms WHERE id = p_room_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Room not found';
  END IF;

  SELECT json_agg(json_build_object(
    'id', id,
    'name', name,
    'is_host', is_host,
    'is_connected', is_connected,
    'cards', cards
  ) ORDER BY created_at) INTO v_players
  FROM players WHERE room_id = p_room_id;

  SELECT json_agg(json_build_object(
    'id', id,
    'player_name', player_name,
    'card_number', card_number,
    'win_type', win_type,
    'announced_at', announced_at
  ) ORDER BY announced_at) INTO v_winners
  FROM winners WHERE room_id = p_room_id;

  RETURN json_build_object(
    'room', json_build_object(
      'id', v_room.id,
      'code', v_room.code,
      'status', v_room.status,
      'drawn_numbers', v_room.drawn_numbers,
      'current_number', v_room.current_number,
      'host_id', v_room.host_id,
      'max_players', v_room.max_players
    ),
    'players', COALESCE(v_players, '[]'::json),
    'winners', COALESCE(v_winners, '[]'::json)
  );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- =====================================================
-- ROW LEVEL SECURITY
-- =====================================================
ALTER TABLE rooms ENABLE ROW LEVEL SECURITY;
ALTER TABLE players ENABLE ROW LEVEL SECURITY;
ALTER TABLE winners ENABLE ROW LEVEL SECURITY;

-- Allow anonymous read/write via SECURITY DEFINER functions primarily.
-- For Realtime we need SELECT policies.

CREATE POLICY "Anyone can read rooms" ON rooms FOR SELECT USING (true);
CREATE POLICY "Anyone can read players" ON players FOR SELECT USING (true);
CREATE POLICY "Anyone can read winners" ON winners FOR SELECT USING (true);

-- Inserts/updates go through SECURITY DEFINER functions, so no broad write policies needed.
-- But Realtime presence may need limited write; we keep it tight.

-- =====================================================
-- REALTIME PUBLICATION
-- =====================================================
-- Enable realtime for the tables (run in Supabase dashboard or here)
-- ALTER PUBLICATION supabase_realtime ADD TABLE rooms;
-- ALTER PUBLICATION supabase_realtime ADD TABLE players;
-- ALTER PUBLICATION supabase_realtime ADD TABLE winners;

-- Note: In Supabase Dashboard → Database → Replication, enable the tables
-- rooms, players, winners for Realtime.

-- =====================================================
-- CLEANUP (optional helper)
-- =====================================================
CREATE OR REPLACE FUNCTION cleanup_old_rooms()
RETURNS void AS $$
BEGIN
  DELETE FROM rooms WHERE created_at < NOW() - INTERVAL '24 hours';
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- =====================================================
-- AFTER RUNNING THE SCHEMA, ENABLE REALTIME:
-- In Supabase Dashboard:
-- 1. Go to Database → Publications (or Replication)
-- 2. Enable the following tables for supabase_realtime:
--    - rooms
--    - players
--    - winners
-- Or run (if you have permission):
-- ALTER PUBLICATION supabase_realtime ADD TABLE rooms;
-- ALTER PUBLICATION supabase_realtime ADD TABLE players;
-- ALTER PUBLICATION supabase_realtime ADD TABLE winners;
-- =====================================================
