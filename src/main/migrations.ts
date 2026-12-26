export const migrations = [
  ['001_initial_schema', `CREATE TABLE IF NOT EXISTS categories (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL UNIQUE,
    icon TEXT,
    sort_order INTEGER DEFAULT 0,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS item_templates (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    category_id INTEGER NOT NULL REFERENCES categories(id),
    name TEXT NOT NULL,
    quantity_expression TEXT DEFAULT '1',
    is_essential BOOLEAN DEFAULT FALSE,
    conditions JSON,
    notes TEXT,
    is_user_created BOOLEAN DEFAULT FALSE,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS trip_templates (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    travel_mode TEXT NOT NULL,
    purpose TEXT NOT NULL,
    climate TEXT NOT NULL,
    duration TEXT NOT NULL,
    distance TEXT NOT NULL,
    companions TEXT DEFAULT 'solo',
    photo_gear_level TEXT DEFAULT 'none',
    is_default BOOLEAN DEFAULT FALSE,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS trips (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    template_id INTEGER REFERENCES trip_templates(id),
    travel_mode TEXT NOT NULL,
    purpose TEXT NOT NULL,
    climate TEXT NOT NULL,
    duration TEXT NOT NULL,
    distance TEXT NOT NULL,
    companions TEXT DEFAULT 'solo',
    photo_gear_level TEXT DEFAULT 'none',
    start_date DATE,
    end_date DATE,
    notes TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS trip_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    trip_id INTEGER NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
    category_id INTEGER NOT NULL REFERENCES categories(id),
    name TEXT NOT NULL,
    quantity INTEGER DEFAULT 1,
    is_essential BOOLEAN DEFAULT FALSE,
    is_packed BOOLEAN DEFAULT FALSE,
    notes TEXT,
    source_template_id INTEGER REFERENCES item_templates(id),
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS user_settings (
    key TEXT PRIMARY KEY,
    value JSON NOT NULL,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS _migrations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL UNIQUE,
    applied_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_item_templates_category ON item_templates(category_id);
CREATE INDEX IF NOT EXISTS idx_trip_items_trip ON trip_items(trip_id);
CREATE INDEX IF NOT EXISTS idx_trip_items_packed ON trip_items(trip_id, is_packed);
CREATE INDEX IF NOT EXISTS idx_trips_created ON trips(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_categories_sort ON categories(sort_order);`],
  ['002_add_destination', `ALTER TABLE trips ADD COLUMN destination_name TEXT;
ALTER TABLE trips ADD COLUMN destination_lat REAL;
ALTER TABLE trips ADD COLUMN destination_lon REAL;

CREATE INDEX IF NOT EXISTS idx_trips_destination ON trips(destination_lat, destination_lon);`],
  ['003_add_user_added_column', `ALTER TABLE trip_items ADD COLUMN is_user_added BOOLEAN DEFAULT FALSE;`],
  ['004_add_packing_time', `ALTER TABLE trips ADD COLUMN packing_time_seconds INTEGER NOT NULL DEFAULT 0;`],
  ['005_add_departure_time', `ALTER TABLE trips ADD COLUMN departure_time TEXT;`],
  ['006_return_packing', `ALTER TABLE trips ADD COLUMN return_departure_time TEXT;

ALTER TABLE trip_items ADD COLUMN is_return_packed BOOLEAN DEFAULT FALSE;

ALTER TABLE trip_items ADD COLUMN is_return_only BOOLEAN DEFAULT FALSE;

CREATE INDEX idx_trip_items_return ON trip_items(trip_id, is_return_packed);`],
] as const;
